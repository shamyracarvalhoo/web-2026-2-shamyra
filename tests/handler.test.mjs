import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../backend/handler.mjs';
import { createAuthorizer } from '../backend/authorizer.mjs';
const noopLogger = { info() {}, warn() {}, error() {} };
const event = (routeKey = '$default', authorizer) => ({ requestContext: { routeKey, authorizer, connectionId: 'connection-1', requestId: 'gateway-1' }, body: JSON.stringify({ requestId: 'question-1', question: 'Explique o Lambda' }) });
function fixture({ expired = false, busy = false, status = 200, askStrands } = {}) {
  const posts = [], calls = [], logs = [];
  let fetchCount = 0;
  const handler = createHandler({
    db: { async send(command) {
      calls.push(command);
      if (command.constructor.name === 'GetCommand') return { Item: { sub: 'user-1', expiresAt: Math.floor(Date.now() / 1000) + (expired ? -5 : 600) } };
      if (busy && command.input.UpdateExpression?.startsWith('SET')) throw Object.assign(new Error('busy'), { name: 'ConditionalCheckFailedException' });
      return {};
    } },
    secrets: { async send() { return { SecretString: '{"apiKey":"secret-for-test"}' }; } },
    management: { async send(command) { posts.push(command); return {}; } },
    fetchImpl: async (_url, options) => {
      fetchCount++;
      assert.equal(options.headers['x-goog-api-key'], 'secret-for-test');
      assert.equal(JSON.parse(options.body).contents[0].parts[0].text, 'Explique o Lambda');
      return { ok: status === 200, status, async json() { return { candidates: [{ content: { parts: [{ text: 'Resposta de teste' }] } }] }; } };
    },
    askStrands,
    env: { CONNECTIONS_TABLE: 'connections', GEMINI_MODEL: 'test-model', GEMINI_SECRET_ARN: 'test-secret', STRANDS_FUNCTION_NAME: askStrands && 'test-strands' },
    logger: { info(value) { logs.push(value); }, warn(value) { logs.push(value); }, error(value) { logs.push(value); } },
  });
  return { handler, posts, calls, logs, fetchCount: () => fetchCount };
}
test('authorizer refuses a wrong origin before verifying a token', async () => {
  let verified = false;
  const auth = createAuthorizer({ async verify() { verified = true; } }, ['https://chat.example.com'], noopLogger);
  await assert.rejects(auth({ headers: { Origin: 'https://evil.example.com' }, queryStringParameters: { access_token: 'x' } }), /Unauthorized/);
  assert.equal(verified, false);
});
test('authorizer rejects invalid tokens and limits policy to the requested connection ARN', async () => {
  const e = { headers: { Origin: 'https://chat.example.com' }, queryStringParameters: { access_token: 'test' }, methodArn: 'arn:connect' };
  const bad = createAuthorizer({ async verify() { throw new Error('JWT expired'); } }, ['https://chat.example.com'], noopLogger);
  await assert.rejects(bad(e), /Unauthorized/);
  const good = createAuthorizer({ async verify(token) { assert.equal(token, 'test'); return { sub: 'user', exp: 1234 }; } }, ['https://chat.example.com']);
  const result = await good(e);
  assert.equal(result.context.expiresAt, 1234);
  assert.equal(result.policyDocument.Statement[0].Resource, 'arn:connect');
});
test('$connect refuses absent authentication and stores verified expiration', async () => {
  const f = fixture();
  assert.equal((await f.handler(event('$connect'))).statusCode, 401);
  const auth = { sub: 'user-1', expiresAt: Math.floor(Date.now() / 1000) + 600 };
  assert.equal((await f.handler(event('$connect', auth))).statusCode, 200);
  assert.equal(f.calls[0].input.Item.expiresAt, auth.expiresAt);
  assert.equal(f.fetchCount(), 0);
});
test('expired sessions are disconnected without consulting Gemini', async () => {
  const f = fixture({ expired: true });
  await f.handler(event());
  assert.equal(f.fetchCount(), 0);
  assert.equal(JSON.parse(f.posts[0].input.Data).code, 'SESSION_EXPIRED');
  assert.equal(f.posts[1].constructor.name, 'DeleteConnectionCommand');
});
test('$default sends the Gemini response via the management API and releases the lock', async () => {
  const f = fixture();
  assert.equal((await f.handler(event())).statusCode, 200);
  assert.equal(f.fetchCount(), 1);
  assert.deepEqual(JSON.parse(f.posts[0].input.Data), { type: 'answer', requestId: 'question-1', text: 'Resposta de teste' });
  assert.equal(f.calls.at(-1).input.UpdateExpression, 'REMOVE busyUntil');
  assert.ok(f.logs.some((entry) => JSON.parse(entry).event === 'answer_sent'));
  assert.ok(!f.logs.join('').includes('secret-for-test'));
});
test('rate limited messages do not call Gemini', async () => {
  const f = fixture({ busy: true });
  await f.handler(event());
  assert.equal(f.fetchCount(), 0);
  assert.equal(JSON.parse(f.posts[0].input.Data).type, 'error');
});
test('Gemini quota errors become useful messages and release the lock', async () => {
  const f = fixture({ status: 429 });
  await f.handler(event());
  const reply = JSON.parse(f.posts[0].input.Data);
  assert.equal(reply.requestId, 'question-1');
  assert.match(reply.message, /limite/);
  assert.equal(f.calls.at(-1).input.UpdateExpression, 'REMOVE busyUntil');
});
test('Strands receives a private session per authenticated connection and no browser history', async () => {
  const calls = [];
  const f = fixture({ async askStrands(name, input) { calls.push({ name, input }); return 'Resposta com memória'; } });
  const message = event();
  message.body = JSON.stringify({ requestId: 'question-1', question: '  Onde perdi a garrafa? ', history: [
    { role: 'user', text: 'Histórico enviado pelo navegador' },
    { role: 'model', text: 'Texto enviado pelo navegador' },
  ] });
  await f.handler(message);
  await f.handler(message);
  await f.handler({ ...message, requestContext: { ...message.requestContext, connectionId: 'connection-2' } });
  assert.equal(f.fetchCount(), 0);
  assert.equal(calls[0].name, 'test-strands');
  assert.deepEqual(Object.keys(calls[0].input).sort(), ['question', 'sessionId']);
  assert.equal(calls[0].input.question, 'Onde perdi a garrafa?');
  assert.match(calls[0].input.sessionId, /^[0-9a-f]{64}$/);
  assert.equal(calls[0].input.sessionId, calls[1].input.sessionId);
  assert.notEqual(calls[0].input.sessionId, calls[2].input.sessionId);
  assert.equal(JSON.parse(f.posts[0].input.Data).text, 'Resposta com memória');
});
