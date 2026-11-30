import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { CloudFormationClient, CreateStackCommand, UpdateStackCommand, DescribeStacksCommand, DescribeStackEventsCommand } from '@aws-sdk/client-cloudformation';
import { S3Client, HeadBucketCommand, CreateBucketCommand, PutPublicAccessBlockCommand, PutBucketEncryptionCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { ACMClient, DescribeCertificateCommand } from '@aws-sdk/client-acm';
import { SSMClient, SendCommandCommand, GetCommandInvocationCommand } from '@aws-sdk/client-ssm';
import { settings, projectRoot } from './settings.mjs';
import { buildProject } from './build.mjs';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function main() {
  const config = await settings();
  const cf = new CloudFormationClient({ region: config.region });
  let existing;
  try { existing = (await cf.send(new DescribeStacksCommand({ StackName: config.stackName }))).Stacks[0]; }
  catch (error) { if (error.name !== 'ValidationError' || !error.message.includes('does not exist')) throw error; }
  if (existing?.StackStatus === 'ROLLBACK_COMPLETE') {
    throw new Error(`A pilha ${config.stackName} foi revertida durante a criação. Use um novo stackName para a tentativa corrigida.`);
  }
  await buildProject();
  let agentZip;
  if (config.chatProvider === 'strands') {
    const python = process.env.STRANDS_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
    const packaging = spawnSync(python, [path.join(projectRoot, 'strands-agent/package.py')], { stdio: 'inherit' });
    if (packaging.status !== 0) throw new Error('Falha ao empacotar o agente Strands. Confira o Python com pip e o acesso ao PyPI.');
    agentZip = await readFile(path.join(projectRoot, '.build/strands.zip'));
  }
  const s3 = new S3Client({ region: config.region });
  const identity = await new STSClient({ region: config.region }).send(new GetCallerIdentityCommand({}));
  const certificateDomains = new Map();
  for (const [hostname, arn] of [[config.frontendDomain,config.frontendCertificateArn],[config.persistenceDomain,config.frontendCertificateArn],[config.chatDomain,config.chatCertificateArn]]) {
    if (!hostname) continue;
    if (!certificateDomains.has(arn)) certificateDomains.set(arn, []);
    certificateDomains.get(arn).push(hostname);
  }
  for (const [arn, hostnames] of certificateDomains) {
    if (arn.split(':')[4] !== identity.Account) throw new Error('O certificado pertence a outra conta AWS. Confira a sessão do laboratório antes de publicar.');
    const certificate = (await new ACMClient({ region: arn.split(':')[3] }).send(new DescribeCertificateCommand({ CertificateArn: arn }))).Certificate;
    if (certificate.Status !== 'ISSUED') throw new Error(`O certificado ainda não está emitido (${certificate.Status}). Cadastre os CNAME de validação no DNS e aguarde o status Emitido antes de publicar.`);
    const coveredNames = new Set([certificate.DomainName, ...(certificate.SubjectAlternativeNames || [])]);
    for (const hostname of hostnames) {
      if (!coveredNames.has(hostname) && !coveredNames.has(`*.${hostname.split('.').slice(1).join('.')}`)) throw new Error(`O certificado não cobre ${hostname}.`);
    }
  }
  console.log(`Publicando na conta ${identity.Account}, região ${config.region}. Recursos AWS podem gerar cobrança.`);
  const bucket = `${config.stackName}-artifacts-${identity.Account}-${config.region}`;
  try { await s3.send(new HeadBucketCommand({ Bucket: bucket })); }
  catch (error) {
    if (error.$metadata?.httpStatusCode !== 404) throw error;
    await s3.send(new CreateBucketCommand({ Bucket: bucket, ...(config.region !== 'us-east-1' ? { CreateBucketConfiguration: { LocationConstraint: config.region } } : {}) }));
  }
  await s3.send(new PutPublicAccessBlockCommand({ Bucket: bucket, PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true } }));
  await s3.send(new PutBucketEncryptionCommand({ Bucket: bucket, ServerSideEncryptionConfiguration: { Rules: [{ ApplyServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }] } }));
  const zip = await readFile(path.join(projectRoot, '.build/lambda.zip'));
  const codeKey = `lambda/${createHash('sha256').update(zip).digest('hex')}.zip`;
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: codeKey, Body: zip }));
  const strandsKey = agentZip ? `lambda/strands-${createHash('sha256').update(agentZip).digest('hex')}.zip` : '';
  if (agentZip) await s3.send(new PutObjectCommand({ Bucket: bucket, Key: strandsKey, Body: agentZip }));
  const apiKey = `${config.stackName}/api/current.cjs`;
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: apiKey, Body: await readFile(path.join(projectRoot, '.build/api.cjs')) }));
  const frontendKey = `${config.stackName}/frontend/current.zip`;
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: frontendKey, Body: await readFile(path.join(projectRoot, '.build/site.zip')) }));
  const TemplateBody = await readFile(path.join(projectRoot, '.build/template.json'), 'utf8');
  const inputs = { CodeBucket: bucket, CodeKey: codeKey, ApiCodeKey: apiKey, FrontendCodeKey: frontendKey, ExistingLambdaRoleName: config.existingLambdaRoleName ?? 'LabRole', ExistingInstanceProfileName: config.existingInstanceProfileName ?? 'LabInstanceProfile', InstanceType: config.instanceType || 't3.micro', FrontendDomain: config.frontendDomain || '', ApiDomain: config.chatDomain, FrontendCertificateArn: config.frontendCertificateArn || '', ApiCertificateArn: config.chatCertificateArn, GeminiModel: config.geminiModel || 'gemini-3.8-flash' };
  inputs.PersistenceDomain = config.persistenceDomain || '';
  inputs.StrandsCodeKey = strandsKey;
  inputs.BedrockModelId = config.bedrockModelId || 'amazon.nova-lite-v1:0';
  const parameters = { StackName: config.stackName, TemplateBody, Capabilities: ['CAPABILITY_IAM'], Parameters: Object.entries(inputs).map(([ParameterKey, ParameterValue]) => ({ ParameterKey, ParameterValue })) };
  let changed = true;
  if (existing) {
    try { await cf.send(new UpdateStackCommand(parameters)); }
    catch (error) { if (!error.message.includes('No updates are to be performed')) throw error; changed = false; }
  } else await cf.send(new CreateStackCommand(parameters));
  let stack;
  const started = Date.now();
  if (changed) console.log('Criando/atualizando infraestrutura. A EC2 e o balanceador podem levar vários minutos.');
  for (;;) {
    stack = (await cf.send(new DescribeStacksCommand({ StackName: config.stackName }))).Stacks[0];
    const status = stack.StackStatus;
    if (!changed || ['CREATE_COMPLETE', 'UPDATE_COMPLETE'].includes(status)) break;
    if (!status.endsWith('_IN_PROGRESS') || Date.now() - started > 45 * 60000) {
      const events = await cf.send(new DescribeStackEventsCommand({ StackName: config.stackName }));
      for (const event of (events.StackEvents || []).filter((e) => e.ResourceStatus?.endsWith('FAILED') && !/resource creation cancell?ed/i.test(e.ResourceStatusReason || '')).slice(0, 5)) console.error(`${event.LogicalResourceId}: ${event.ResourceStatusReason}`);
      throw new Error(`CloudFormation: ${status}. Consulte os eventos da stack antes de tentar novamente.`);
    }
    console.log(`Infraestrutura: ${status}`);
    await wait(15000);
  }
  const outputs = Object.fromEntries(stack.Outputs.map((o) => [o.OutputKey, o.OutputValue]));
  await writeFile(path.join(projectRoot, 'deployment-outputs.json'), JSON.stringify(outputs, null, 2));
  const frontendConfig = `window.APP_CONFIG = ${JSON.stringify({ demoMode:false, apiBase:outputs.ApiBase, cognitoDomain: outputs.CognitoDomain, clientId: outputs.ClientId, websocketUrl: outputs.WebSocketUrl }, null, 2)};\n`;
  await writeFile(path.join(projectRoot, 'dist/config.js'), frontendConfig);
  await writeFile(path.join(projectRoot, 'frontend/config.local.js'), frontendConfig);
  console.log('Aguardando a EC2 ficar disponível no Systems Manager para verificar o site e a API.');
  const ssm=new SSMClient({region:config.region});
  let commandId;
  for(let attempt=0;attempt<32;attempt++) {
    try { commandId=(await ssm.send(new SendCommandCommand({InstanceIds:[outputs.InstanceId],DocumentName:'AWS-RunShellScript',Parameters:{commands:['set -e','cloud-init status --wait','systemctl restart reencontra.service','curl -fsS http://127.0.0.1:8080/ >/dev/null']},TimeoutSeconds:600}))).Command.CommandId;break; }
    catch(error){if(!['InvalidInstanceId','InvalidInstanceIdException'].includes(error.name))throw error;console.log('Inicialização da EC2 em andamento...');await wait(15000);}
  }
  if(!commandId)throw new Error('A EC2 ainda não está pronta no Systems Manager. Verifique a instância e o perfil IAM; depois publique novamente.');
  for(let attempt=0;;attempt++){
    let result;
    try{result=await ssm.send(new GetCommandInvocationCommand({CommandId:commandId,InstanceId:outputs.InstanceId}));}
    catch(error){if(error.name!=='InvocationDoesNotExist')throw error;}
    if(result?.Status==='Success')break;
    if((result&&['Failed','Cancelled','TimedOut'].includes(result.Status))||attempt>65)throw new Error('A API não iniciou na EC2. Consulte o comando no Systems Manager e o arquivo /var/log/cloud-init-output.log.');
    await wait(10000);
  }
  console.log(`Frontend publicado: ${outputs.FrontendUrl}`);
  console.log(`WebSocket: ${outputs.WebSocketUrl}`);
  if (agentZip) console.log(`Agente Strands: ${outputs.StrandsFunctionName}`);
  else console.log('Configure a chave do Gemini com: npm run secret');
  if (outputs.ApiDnsTarget) console.log(`DNS do chat: ${config.chatDomain} CNAME ${outputs.ApiDnsTarget}`);
  if (config.persistenceDomain) console.log(`DNS da API de persistência: ${config.persistenceDomain} CNAME ${outputs.SiteDnsTarget}`);
  if (config.frontendDomain) console.log(`DNS do site: ${config.frontendDomain} CNAME ${outputs.SiteDnsTarget}`);
  console.log('A publicação não verifica DNS, login ou geração de respostas. Faça o roteiro de validação do README.');
}
await main().catch((error) => { console.error(error.message); process.exitCode = 1; });
