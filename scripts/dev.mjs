import { createServer } from 'node:http';
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { localStore } from '../backend/local-store.mjs';
import { createService } from '../backend/service.mjs';
import { api, json } from '../backend/http.mjs';
import { AppError } from '../backend/domain.mjs';
import { seed } from '../backend/seed.mjs';
const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const uploads = new Map();
const photos = {
  async upload(userId, size) { const imageKey = `objects/${userId}/${randomUUID()}.jpg`; const token = randomUUID(); uploads.set(token, { imageKey, size, expires: Date.now()+300000 }); return { imageKey, uploadUrl: `/local-upload/${token}` }; },
  async read(key) { return `/local-photo/${key}`; },
  async verify(key) { try { await stat(path.join(root, '.local/photos', key)); } catch { throw new AppError(400, 'Envie a fotografia novamente.'); } },
};
const service = createService(await localStore(path.join(root, '.local'), seed), photos);
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg' };
const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname.startsWith('/api/')) return api(req, res, { service, async authenticate(req) {
    if (!req.headers['x-demo-user']) return null;
    const admin = req.headers['x-demo-user'] === 'demo-admin';
    return { id: admin ? 'demo-admin' : 'demo-student', name: admin ? 'Administração · modo local' : 'Shamyra · modo local', email: '', admin };
  } });
  try {
    if (pathname.startsWith('/local-upload/') && req.method === 'PUT') {
      const token = pathname.split('/').pop(); const upload = uploads.get(token);
      if (!upload || upload.expires < Date.now()) throw new Error('expired');
      uploads.delete(token);
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 2097152) throw new Error('size'); chunks.push(chunk); }
      const bytes = Buffer.concat(chunks);
      if (size !== upload.size || bytes[0] !== 255 || bytes[1] !== 216) throw new Error('image');
      const target = path.join(root, '.local/photos', upload.imageKey);
      await mkdir(path.dirname(target), { recursive: true }); await writeFile(target, bytes);
      json(res, 200, { ok: true }); return;
    }
    if (pathname === '/config.js') {
      let config = { demoMode: true, apiBase: '/api', cognitoDomain: '', clientId: '', websocketUrl: '' };
      res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' }); res.end(`window.APP_CONFIG = ${JSON.stringify(config)};`); return;
    }
    const base = pathname.startsWith('/local-photo/') ? path.join(root, '.local/photos') : path.join(root, 'frontend');
    const relative = pathname.startsWith('/local-photo/') ? pathname.slice('/local-photo/'.length) : pathname === '/' ? 'index.html' : pathname.slice(1);
    const target = path.resolve(base, decodeURIComponent(relative));
    if (!target.startsWith(base+path.sep)) throw new Error('path');
    const content = await readFile(target);
    res.writeHead(200, { 'Content-Type': mime[path.extname(target)] || 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(content);
  } catch { res.writeHead(404); res.end('Não encontrado'); }
});
server.listen(5180, '127.0.0.1', () => console.log('Reencontra UFERSA: http://localhost:5180 · modo local com dados de exemplo'));
