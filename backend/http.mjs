import { AppError } from './domain.mjs';
export async function jsonBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) { size += chunk.length; if (size > 32000) throw new AppError(413, 'Requisição muito grande.'); chunks.push(chunk); }
  if (!size) return {};
  try { const data = JSON.parse(Buffer.concat(chunks).toString('utf8')); if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error(); return data; }
  catch { throw new AppError(400, 'Formato da requisição inválido.'); }
}
export const json = (res, code, value) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(value)); };
export async function api(req, res, { service, authenticate }) {
  try {
    const user = await authenticate(req);
    const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await jsonBody(req) : {};
    const result = await service({ method: req.method, pathname: new URL(req.url, 'http://localhost').pathname, data: body, user });
    json(res, 200, result);
  } catch (error) {
    if (!(error instanceof AppError)) console.error(JSON.stringify({ event: 'api_error', name: error.name }));
    json(res, error.status || 500, { error: error instanceof AppError ? error.message : 'O servidor não conseguiu concluir a operação.' });
  }
}
