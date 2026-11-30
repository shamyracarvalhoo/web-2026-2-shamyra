import { readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { CloudFormationClient, CreateStackCommand, UpdateStackCommand, DescribeStacksCommand, DescribeStackEventsCommand } from '@aws-sdk/client-cloudformation';
import { S3Client, HeadBucketCommand, CreateBucketCommand, PutPublicAccessBlockCommand, PutBucketEncryptionCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { ACMClient, DescribeCertificateCommand } from '@aws-sdk/client-acm';
import { CloudFrontClient, CreateInvalidationCommand } from '@aws-sdk/client-cloudfront';
import { EC2Client, DescribeManagedPrefixListsCommand } from '@aws-sdk/client-ec2';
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
  const prefixLists = await new EC2Client({ region: config.region }).send(new DescribeManagedPrefixListsCommand({ Filters: [{ Name:'prefix-list-name', Values:['com.amazonaws.global.cloudfront.origin-facing'] }] }));
  const prefixListId = prefixLists.PrefixLists[0]?.PrefixListId;
  if (!prefixListId) throw new Error('Não foi possível identificar a lista de IPs do CloudFront na região.');
  const TemplateBody = await readFile(path.join(projectRoot, '.build/template.json'), 'utf8');
  const inputs = { CodeBucket: bucket, CodeKey: codeKey, ApiCodeKey: apiKey, CloudFrontPrefixListId: prefixListId, ExistingLambdaRoleName: config.existingLambdaRoleName ?? 'LabRole', ExistingInstanceProfileName: config.existingInstanceProfileName ?? 'LabInstanceProfile', InstanceType: config.instanceType || 't3.micro', FrontendDomain: config.frontendDomain || '', ApiDomain: config.chatDomain, FrontendCertificateArn: config.frontendCertificateArn || '', ApiCertificateArn: config.chatCertificateArn, GeminiModel: config.geminiModel || 'gemini-3.8-flash' };
  inputs.PersistenceDomain = config.persistenceDomain || '';
  inputs.StrandsCodeKey = strandsKey;
  inputs.BedrockModelId = config.bedrockModelId || 'amazon.nova-lite-v1:0';
  const parameters = { StackName: config.stackName, TemplateBody, Capabilities: ['CAPABILITY_IAM'], Parameters: Object.entries(inputs).map(([ParameterKey, ParameterValue]) => ({ ParameterKey, ParameterValue })) };
  let changed = true;
  if (existing) {
    parameters.Parameters.push({ ParameterKey:'FallbackFrontendUrl', UsePreviousValue:true });
    try { await cf.send(new UpdateStackCommand(parameters)); }
    catch (error) { if (!error.message.includes('No updates are to be performed')) throw error; changed = false; }
  } else await cf.send(new CreateStackCommand(parameters));
  let stack;
  const started = Date.now();
  if (changed) console.log('Criando/atualizando infraestrutura. O CloudFront pode levar vários minutos.');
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
  if (!config.frontendDomain && stack.Parameters.find((p) => p.ParameterKey === 'FallbackFrontendUrl')?.ParameterValue !== outputs.FrontendUrl) {
    console.log('Configurando o endereço CloudFront para login e fotografias.');
    await cf.send(new UpdateStackCommand({ ...parameters, Parameters:[...parameters.Parameters.filter((p) => p.ParameterKey !== 'FallbackFrontendUrl'),{ParameterKey:'FallbackFrontendUrl',ParameterValue:outputs.FrontendUrl}] }));
    const deadline=Date.now()+15*60000;
    for (;;) {
      const check=(await cf.send(new DescribeStacksCommand({StackName:config.stackName}))).Stacks[0];
      if(check.StackStatus==='UPDATE_COMPLETE')break;
      if(!check.StackStatus.endsWith('_IN_PROGRESS')||Date.now()>deadline)throw new Error(`Falha ao configurar callback: ${check.StackStatus}`);
      await wait(15000);
    }
  }
  await writeFile(path.join(projectRoot, 'deployment-outputs.json'), JSON.stringify(outputs, null, 2));
  const frontendConfig = `window.APP_CONFIG = ${JSON.stringify({ demoMode:false, apiBase:outputs.ApiBase, cognitoDomain: outputs.CognitoDomain, clientId: outputs.ClientId, websocketUrl: outputs.WebSocketUrl }, null, 2)};\n`;
  await writeFile(path.join(projectRoot, 'dist/config.js'), frontendConfig);
  await writeFile(path.join(projectRoot, 'frontend/config.local.js'), frontendConfig);
  const mime = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.svg':'image/svg+xml' };
  async function uploadDirectory(directory,prefix='') {
    for(const entry of await readdir(directory,{withFileTypes:true})) {
      const key=prefix+entry.name, filename=path.join(directory,entry.name);
      if(entry.isDirectory())await uploadDirectory(filename,`${key}/`);
      else await s3.send(new PutObjectCommand({Bucket:outputs.FrontendBucket,Key:key,Body:await readFile(filename),ContentType:mime[path.extname(key)]||'application/octet-stream',CacheControl:'no-cache, no-store, must-revalidate'}));
    }
  }
  await uploadDirectory(path.join(projectRoot,'dist'));
  console.log('Aguardando a API EC2 ficar disponível no Systems Manager para carregar a versão atual.');
  const ssm=new SSMClient({region:config.region});
  let commandId;
  for(let attempt=0;attempt<32;attempt++) {
    try { commandId=(await ssm.send(new SendCommandCommand({InstanceIds:[outputs.InstanceId],DocumentName:'AWS-RunShellScript',Parameters:{commands:['set -e','cloud-init status --wait','systemctl restart reencontra.service']},TimeoutSeconds:600}))).Command.CommandId;break; }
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
  await new CloudFrontClient({ region: 'us-east-1' }).send(new CreateInvalidationCommand({ DistributionId: outputs.DistributionId, InvalidationBatch: { CallerReference: `orbita-${Date.now()}`, Paths: { Quantity: 1, Items: ['/*'] } } }));
  console.log(`Frontend publicado: ${outputs.FrontendUrl}`);
  console.log(`WebSocket: ${outputs.WebSocketUrl}`);
  if (agentZip) console.log(`Agente Strands: ${outputs.StrandsFunctionName}`);
  else console.log('Configure a chave do Gemini com: npm run secret');
  if (outputs.ApiDnsTarget) console.log(`DNS do chat: ${config.chatDomain} CNAME ${outputs.ApiDnsTarget}`);
  if (config.persistenceDomain) console.log(`DNS da API de persistência: ${config.persistenceDomain} CNAME ${outputs.CloudFrontDomain}`);
  if (config.frontendDomain) console.log(`DNS do site: ${config.frontendDomain} CNAME ${outputs.CloudFrontDomain}`);
  console.log('A publicação não verifica DNS, login ou geração de respostas. Faça o roteiro de validação do README.');
}
await main().catch((error) => { console.error(error.message); process.exitCode = 1; });
