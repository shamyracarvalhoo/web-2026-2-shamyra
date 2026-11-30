import { CognitoJwtVerifier } from 'aws-jwt-verify';
export function createAuthorizer(verifier, allowedOrigins, logger = console) {
const origins = new Set(allowedOrigins);
return async function authorize(event) {
  try {
    const headers = Object.fromEntries(Object.entries(event.headers || {}).map(([key, value]) => [key.toLowerCase(), value]));
    if (!origins.has(headers.origin)) throw new Error('Origin');
    const claims = await verifier.verify(event.queryStringParameters?.access_token || '');
    return {
      principalId: claims.sub,
      policyDocument: { Version: '2012-10-17', Statement: [{ Action: 'execute-api:Invoke', Effect: 'Allow', Resource: event.methodArn }] },
      context: { sub: claims.sub, expiresAt: claims.exp },
    };
  } catch {
    // Do not log the event: it includes the bearer token in the query string.
    logger.warn(JSON.stringify({ event: 'connection_denied', requestId: event.requestContext?.requestId }));
    throw new Error('Unauthorized');
  }
};
}
let authorize;
export async function handler(event) {
  authorize ??= createAuthorizer(
    CognitoJwtVerifier.create({ userPoolId: process.env.USER_POOL_ID, tokenUse: 'access', clientId: process.env.CLIENT_ID }),
    (process.env.ALLOWED_ORIGINS || '').split(','),
  );
  return authorize(event);
}
