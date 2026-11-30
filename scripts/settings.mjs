import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
export async function settings() {
  let config;
  try { config = JSON.parse(await readFile(new URL('../deploy.local.json', import.meta.url), 'utf8')); }
  catch { throw new Error('Copie deploy.example.json para deploy.local.json e preencha a configuração.'); }
  if (!/^[a-z][a-z0-9-]{1,19}$/.test(config.stackName || '')) throw new Error('stackName: use 2 a 20 letras minúsculas, números ou hífens, começando com letra.');
  if (!/^[a-z]{2}-[a-z]+-\d$/.test(config.region || '')) throw new Error('Região AWS inválida.');
  if (config.chatProvider && !['gemini','strands'].includes(config.chatProvider)) throw new Error('chatProvider: use gemini ou strands.');
  if (config.profile && !process.env.AWS_ACCESS_KEY_ID) process.env.AWS_PROFILE = config.profile;
  else if (process.env.AWS_ACCESS_KEY_ID) delete process.env.AWS_PROFILE;
  process.env.AWS_REGION = config.region;
  config.chatDomain ??= config.apiDomain || '';
  config.chatCertificateArn ??= config.apiCertificateArn || '';
  for (const key of ['frontendDomain', 'persistenceDomain', 'chatDomain']) {
    if (config[key] && !/^(?=.{1,253}$)[a-z0-9]+(?:[a-z0-9.-]*[a-z0-9])$/.test(config[key])) throw new Error(`${key}: use apenas o DNS, sem https:// ou caminhos.`);
  }
  if (Boolean(config.frontendDomain) !== Boolean(config.frontendCertificateArn)) throw new Error('Preencha frontendDomain e frontendCertificateArn juntos.');
  if (Boolean(config.chatDomain) !== Boolean(config.chatCertificateArn)) throw new Error('Preencha chatDomain e chatCertificateArn juntos.');
  if (config.persistenceDomain && !config.frontendDomain) throw new Error('Informe frontendDomain e um certificado que cubra os endereços do site e da API.');
  const domains = [config.frontendDomain,config.persistenceDomain,config.chatDomain].filter(Boolean);
  if (new Set(domains).size !== domains.length) throw new Error('Os domínios do site, da API e do chat devem ser distintos.');
  if (config.frontendCertificateArn && !config.frontendCertificateArn.startsWith('arn:aws:acm:us-east-1:')) throw new Error('O certificado do frontend deve ser do ACM em us-east-1.');
  if (config.chatCertificateArn && !config.chatCertificateArn.startsWith(`arn:aws:acm:${config.region}:`)) throw new Error('O certificado do chat deve estar na mesma região do WebSocket.');
  return config;
}
export const projectRoot = fileURLToPath(new URL('../', import.meta.url));
