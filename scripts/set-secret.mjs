import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { readFile } from 'node:fs/promises';
import { SecretsManagerClient, PutSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { settings } from './settings.mjs';
async function main() {
  const config = await settings();
  const outputs = JSON.parse(await readFile(new URL('../deployment-outputs.json', import.meta.url), 'utf8'));
  let apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    if (!process.stdin.isTTY) throw new Error('Execute em um terminal interativo ou defina GEMINI_API_KEY apenas no ambiente do processo.');
    process.stdout.write('Cole a chave do Gemini (entrada oculta) e pressione Enter: ');
    const muted = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
    const rl = createInterface({ input: process.stdin, output: muted, terminal: true });
    try { apiKey = (await rl.question('')).trim(); } finally { rl.close(); process.stdout.write('\n'); }
  }
  if (!apiKey || /\s/.test(apiKey)) throw new Error('Chave vazia ou inválida.');
  await new SecretsManagerClient({ region: config.region }).send(new PutSecretValueCommand({ SecretId: outputs.GeminiSecretArn, SecretString: JSON.stringify({ apiKey }) }));
  apiKey = undefined;
  console.log('Chave salva no AWS Secrets Manager. Não foi gravada nos arquivos do projeto.');
}
await main().catch((error) => { console.error(error.message); process.exitCode = 1; });
