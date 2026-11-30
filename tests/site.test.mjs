import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createSite, setApiCors } from '../backend/site.mjs';

const config = { apiBase: 'https://api.example.com/api', demoMode: false, websocketUrl: 'wss://chat.example.com' };
const site = createSite(fileURLToPath(new URL('../frontend/', import.meta.url)), config);

function response() {
  return {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    writeHead(status, headers) { this.status = status; Object.assign(this.headers, headers); },
    end(body) { this.body = body; },
  };
}

test('serves the frontend and its generated config through the production server', async () => {
  const index = response();
  await site({ method: 'GET' }, index, '/');
  assert.equal(index.status, 200);
  assert.match(index.body.toString(), /Reencontra/);
  assert.match(index.headers['Content-Security-Policy'], /https:\/\/api\.example\.com/);

  const configResponse = response();
  await site({ method: 'GET' }, configResponse, '/config.js');
  assert.equal(configResponse.status, 200);
  assert.equal(configResponse.body, `window.APP_CONFIG = ${JSON.stringify(config)};\n`);

  const privateSource = response();
  await site({ method: 'GET' }, privateSource, '/assets/../config.local.js');
  assert.equal(privateSource.status, 404);
});

test('allows browser API requests from the configured site origin', () => {
  const allowed = response();
  setApiCors({ headers: { origin: 'https://www.example.com' } }, allowed, 'https://www.example.com');
  assert.equal(allowed.headers['Access-Control-Allow-Origin'], 'https://www.example.com');
  assert.match(allowed.headers['Access-Control-Allow-Headers'], /Authorization/);

  const untrusted = response();
  setApiCors({ headers: { origin: 'https://other.example.com' } }, untrusted, 'https://www.example.com');
  assert.equal(untrusted.headers['Access-Control-Allow-Origin'], undefined);
});
