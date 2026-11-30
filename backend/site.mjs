import { readFile } from 'node:fs/promises';
import path from 'node:path';

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};
const files = new Set(['/app.js', '/assistant.js', '/auth.js', '/styles.css']);
const assets = /^\/assets\/[a-z0-9_-]+\.svg$/i;

export function createSite(directory, config) {
  const apiOrigin = new URL(config.apiBase, 'http://localhost');
  const apiSource = config.apiBase.startsWith('/') ? '' : ` ${apiOrigin.origin}`;
  const headers = {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': `default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https://*.amazonaws.com; connect-src 'self' https://*.amazonaws.com https://*.amazoncognito.com wss:${apiSource}; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`,
  };

  return async function site(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { ...headers, Allow: 'GET, HEAD' });
      res.end();
      return;
    }
    if (pathname === '/config.js') {
      const body = `window.APP_CONFIG = ${JSON.stringify(config)};\n`;
      res.writeHead(200, { ...headers, 'Content-Type': contentTypes['.js'] });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }
    if (pathname !== '/' && !files.has(pathname) && !assets.test(pathname)) {
      res.writeHead(404, headers);
      res.end();
      return;
    }
    const filename = pathname === '/' ? 'index.html' : pathname.slice(1);
    try {
      const body = await readFile(path.join(directory, filename));
      res.writeHead(200, { ...headers, 'Content-Type': contentTypes[path.extname(filename)] });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch (error) {
      res.writeHead(error.code === 'ENOENT' ? 404 : 500, headers);
      res.end();
    }
  };
}

export function setApiCors(req, res, frontendOrigin) {
  res.setHeader('Vary', 'Origin');
  if (req.headers.origin !== frontendOrigin) return;
  res.setHeader('Access-Control-Allow-Origin', frontendOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
}
