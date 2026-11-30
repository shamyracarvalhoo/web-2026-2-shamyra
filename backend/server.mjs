import { createServer } from 'node:http';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { awsStore } from './aws-store.mjs';
import { awsPhotos } from './photos.mjs';
import { createService } from './service.mjs';
import { api, json } from './http.mjs';
import { AppError } from './domain.mjs';
if (!process.env.USER_POOL_ID || !process.env.CLIENT_ID || !process.env.ORIGIN_TOKEN) throw new Error('Production authentication settings are required.');
const verifier = CognitoJwtVerifier.create({ userPoolId: process.env.USER_POOL_ID, clientId: process.env.CLIENT_ID, tokenUse: 'access' });
const service = createService(awsStore(), awsPhotos());
const identities = new Map();
async function authenticate(req) {
  const token = req.headers.authorization;
  if (!token) return null;
  if (!token.startsWith('Bearer ')) throw new AppError(401, 'Sessão inválida. Entre novamente.');
  try {
    const claims = await verifier.verify(token.slice(7));
    let identity = identities.get(claims.sub);
    if (!identity || identity.expires < Date.now()) {
      const response = await fetch(new URL('/oauth2/userInfo', process.env.COGNITO_DOMAIN), { headers: { Authorization: token }, signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error('userinfo');
      const details = await response.json();
      if (details.sub !== claims.sub) throw new Error('subject');
      identity = { name: details.name || details.email?.split('@')[0] || 'Usuário UFERSA', email: details.email || '', expires: Date.now() + 300000 };
      if (identities.size > 1000) identities.clear();
      identities.set(claims.sub, identity);
    }
    return { id: claims.sub, name: identity.name, email: identity.email, admin: (claims['cognito:groups'] || []).includes('Administradores') };
  } catch { throw new AppError(401, 'Sua sessão expirou. Entre novamente.'); }
}
createServer((req, res) => {
  if (req.headers['x-origin-token'] !== process.env.ORIGIN_TOKEN) { json(res, 403, { error: 'Origem não autorizada.' }); return; }
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'Cache-Control': 'no-store' }); res.end(); return; }
  api(req, res, { service, authenticate });
}).listen(8080, '0.0.0.0', () => console.log('API listening on 8080'));
