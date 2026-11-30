import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { credentialValue } from './credential-input.mjs';
if (!['deploy','secret'].includes(process.argv[2])) throw new Error('Use lab.mjs deploy ou lab.mjs secret.');
if (!process.stdin.isTTY) throw new Error('Execute em um terminal interativo.');
console.log('Abra o Learner Lab, inicie a sessão e consulte AWS Details → AWS CLI.');
console.log('Cole os três valores abaixo. A entrada é oculta e as credenciais ficam apenas neste processo.');
const muted=new Writable({write(_chunk,_encoding,cb){cb();}});
const rl=createInterface({input:process.stdin,output:muted,terminal:true});
try {
  for(const [name,label] of [['AWS_ACCESS_KEY_ID','aws_access_key_id'],['AWS_SECRET_ACCESS_KEY','aws_secret_access_key'],['AWS_SESSION_TOKEN','aws_session_token']]) {
    for (;;) {
      process.stdout.write(`${label}: `);
      const raw = await rl.question('');
      process.stdout.write('\n');
      try { process.env[name] = credentialValue(label, raw); break; }
      catch (error) { console.log(error.message); }
    }
  }
} finally {rl.close();}
delete process.env.AWS_PROFILE;
try {await import(process.argv[2]==='deploy'?'./deploy.mjs':'./set-secret.mjs');}
finally {for(const name of ['AWS_ACCESS_KEY_ID','AWS_SECRET_ACCESS_KEY','AWS_SESSION_TOKEN'])delete process.env[name];}
