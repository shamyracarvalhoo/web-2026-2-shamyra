import { createHash } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, GetCommand, DeleteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ApiGatewayManagementApiClient, PostToConnectionCommand, DeleteConnectionCommand } from '@aws-sdk/client-apigatewaymanagementapi';
import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { parseMessage, extractAnswer, fitAnswer, InputError } from './validation.mjs';

let lambda;
async function invokeStrands(functionName, message) {
  const { LambdaClient, InvokeCommand } = await import('@aws-sdk/client-lambda');
  lambda ??= new LambdaClient({ maxAttempts: 1 });
  const invocation = await lambda.send(new InvokeCommand({
    FunctionName: functionName,
    Payload: Buffer.from(JSON.stringify(message)),
  }), { abortSignal: AbortSignal.timeout(26000) });
  if (invocation.FunctionError) throw new Error('STRANDS_FAILED');
  const { answer } = JSON.parse(Buffer.from(invocation.Payload).toString('utf8'));
  if (typeof answer !== 'string' || !answer.trim()) throw new Error('STRANDS_FAILED');
  return fitAnswer(answer.trim());
}
export function createHandler({
  db = DynamoDBDocumentClient.from(new DynamoDBClient({})),
  secrets = new SecretsManagerClient({}),
  management = new ApiGatewayManagementApiClient({ endpoint: process.env.MANAGEMENT_ENDPOINT }),
  fetchImpl = fetch,
  askStrands = invokeStrands,
  env = process.env,
  logger = console,
} = {}) {
// Always use the execute-api endpoint: custom domain mappings do not use /prod.
const table = env.CONNECTIONS_TABLE;
let cachedSecret;
async function apiKey() {
  if (!cachedSecret || cachedSecret.expires < Date.now()) {
    const secret = await secrets.send(new GetSecretValueCommand({ SecretId: env.GEMINI_SECRET_ARN }));
    const value = JSON.parse(secret.SecretString || '{}').apiKey;
    if (!value) throw new Error('GEMINI_NOT_CONFIGURED');
    cachedSecret = { value, expires: Date.now() + 60000 };
  }
  return cachedSecret.value;
}
async function answerQuestion(parsed, connection) {
  if (env.STRANDS_FUNCTION_NAME) {
    const sessionId = createHash('sha256')
      .update(JSON.stringify([connection.sub, connection.connectionId]))
      .digest('hex');
    return askStrands(env.STRANDS_FUNCTION_NAME, { question: parsed.question, sessionId });
  }
  const response = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.GEMINI_MODEL)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': await apiKey() },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: 'Você é o assistente do Reencontra. Responda em português brasileiro. Seja conciso, preciso e honesto quando não souber.' }] },
      contents: parsed.contents,
      generationConfig: { maxOutputTokens: 1600 },
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    logger.warn(JSON.stringify({ event: 'gemini_failed', status: response.status, requestId: parsed.requestId }));
    throw new Error(response.status === 429 ? 'QUOTA' : 'GEMINI_FAILED');
  }
  return extractAnswer(await response.json());
}
async function post(connectionId, payload) {
  try {
    await management.send(new PostToConnectionCommand({ ConnectionId: connectionId, Data: Buffer.from(JSON.stringify(payload)) }));
  } catch (error) {
    if (error.$metadata?.httpStatusCode !== 410) throw error;
    await db.send(new DeleteCommand({ TableName: table, Key: { connectionId } }));
  }
}
return async function handle(event) {
  const { connectionId, routeKey, requestId: gatewayRequestId } = event.requestContext;
  const key = { connectionId };
  if (routeKey === '$connect') {
    const auth = event.requestContext.authorizer;
    const expiresAt = Number(auth?.expiresAt);
    if (!auth?.sub || !Number.isFinite(expiresAt) || expiresAt <= Date.now() / 1000) return { statusCode: 401 };
    await db.send(new PutCommand({ TableName: table, Item: { ...key, sub: auth.sub, expiresAt } }));
    logger.info(JSON.stringify({ event: 'connected', connectionId, gatewayRequestId }));
    return { statusCode: 200 };
  }
  if (routeKey === '$disconnect') {
    await db.send(new DeleteCommand({ TableName: table, Key: key }));
    return { statusCode: 200 };
  }
  let requestId;
  let locked = false;
  try {
    const parsed = parseMessage(event.body);
    requestId = parsed.requestId;
    const connection = (await db.send(new GetCommand({ TableName: table, Key: key, ConsistentRead: true }))).Item;
    const now = Math.floor(Date.now() / 1000);
    if (!connection || connection.expiresAt <= now) {
      await post(connectionId, { type: 'error', code: 'SESSION_EXPIRED', requestId, message: 'Sua sessão expirou. Entre novamente.' });
      await management.send(new DeleteConnectionCommand({ ConnectionId: connectionId }));
      return { statusCode: 200 };
    }
    try {
      await db.send(new UpdateCommand({
        TableName: table, Key: key,
        UpdateExpression: 'SET busyUntil = :until, lastMessageAt = :now',
        ConditionExpression: 'attribute_exists(connectionId) AND (attribute_not_exists(busyUntil) OR busyUntil < :now) AND (attribute_not_exists(lastMessageAt) OR lastMessageAt <= :cooldown)',
        ExpressionAttributeValues: { ':until': now + 32, ':now': now, ':cooldown': now - 2 },
      }));
      locked = true;
    } catch (error) {
      if (error.name !== 'ConditionalCheckFailedException') throw error;
      await post(connectionId, { type: 'error', requestId, message: 'Aguarde a resposta anterior antes de enviar outra pergunta.' });
      return { statusCode: 200 };
    }
    logger.info(JSON.stringify({ event: 'message_received', route: routeKey, connectionId, requestId, gatewayRequestId }));
    const text = await answerQuestion(parsed, { sub: connection.sub, connectionId });
    await post(connectionId, { type: 'answer', requestId, text });
    logger.info(JSON.stringify({ event: 'answer_sent', connectionId, requestId, gatewayRequestId }));
  } catch (error) {
    // Log only the error name; provider/SDK errors can carry sensitive details.
    logger.error(JSON.stringify({ event: 'message_failed', error: error.name, requestId, gatewayRequestId }));
    let message = 'Não foi possível gerar a resposta. Tente novamente em instantes.';
    if (error instanceof InputError) message = error.message;
    else if (error.message === 'QUOTA') message = 'O limite do Gemini foi atingido. Aguarde e tente novamente.';
    else if (error.message === 'GEMINI_NOT_CONFIGURED') message = 'A chave do Gemini ainda não foi configurada no servidor.';
    else if (error.name === 'TimeoutError' || error.name === 'AbortError') message = 'O assistente demorou para responder. Tente uma pergunta mais curta.';
    await post(connectionId, { type: 'error', requestId, message });
  } finally {
    if (locked) {
      try { await db.send(new UpdateCommand({ TableName: table, Key: key, UpdateExpression: 'REMOVE busyUntil', ConditionExpression: 'attribute_exists(connectionId)' })); }
      catch (error) { if (error.name !== 'ConditionalCheckFailedException') throw error; }
    }
  }
  return { statusCode: 200 };
};
}
let runtimeHandler;
export async function handler(event) {
  runtimeHandler ??= createHandler();
  return runtimeHandler(event);
}
