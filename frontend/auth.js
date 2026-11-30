const config = window.APP_CONFIG;
let token, timer;
const urlsafe = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const random = () => urlsafe(crypto.getRandomValues(new Uint8Array(32)));
export const getToken = () => token;
export async function login() {
  if (!config.cognitoDomain || !config.clientId) throw new Error('O login Cognito será habilitado depois da publicação na AWS.');
  const state = random(), verifier = random();
  sessionStorage.setItem('reencontra.oauth', JSON.stringify({ state, verifier, created: Date.now() }));
  const challenge = urlsafe(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const url = new URL('/oauth2/authorize', config.cognitoDomain);
  url.search = new URLSearchParams({ client_id: config.clientId, response_type: 'code', redirect_uri: `${location.origin}/`, scope: 'openid email profile', state, code_challenge: challenge, code_challenge_method: 'S256' });
  location.assign(url);
}
export function logout() {
  token = undefined; clearTimeout(timer);
  const url = new URL('/logout', config.cognitoDomain);
  url.search = new URLSearchParams({ client_id: config.clientId, logout_uri: `${location.origin}/` });
  location.assign(url);
}
export async function callback() {
  const params = new URLSearchParams(location.search);
  if (!params.has('code') && !params.has('error')) return;
  history.replaceState({}, '', `/${location.hash}`);
  const saved = JSON.parse(sessionStorage.getItem('reencontra.oauth') || 'null');
  sessionStorage.removeItem('reencontra.oauth');
  if (!saved || saved.state !== params.get('state') || Date.now()-saved.created > 600000) throw new Error('Não foi possível validar o login. Tente novamente.');
  if (params.has('error')) throw new Error('O login foi cancelado ou recusado.');
  const response = await fetch(new URL('/oauth2/token', config.cognitoDomain), { method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded'}, body:new URLSearchParams({ grant_type:'authorization_code', client_id:config.clientId, redirect_uri:`${location.origin}/`, code:params.get('code'), code_verifier:saved.verifier }) });
  if (!response.ok) throw new Error('Não foi possível concluir o login no Cognito.');
  const tokens = await response.json();
  if (!tokens.access_token || !Number.isFinite(tokens.expires_in)) throw new Error('Sessão inválida.');
  token = tokens.access_token;
  timer = setTimeout(() => { token = undefined; window.dispatchEvent(new Event('session-expired')); }, Math.max(0,tokens.expires_in*1000-5000));
}
