import {build} from 'esbuild';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {zipSync,strToU8} from 'fflate';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const root=fileURLToPath(new URL('../',import.meta.url));
const outer=path.resolve(root,'..');
const files={};
for(const [entry,name,format,filename] of [['assessment-authorizer','auth','cjs','authorizer.js'],['assessment-chat','chat','esm','index.mjs']]){
  const result=await build({entryPoints:[path.join(root,`backend/${entry}.mjs`)],bundle:true,platform:'node',target:'node22',format,write:false,minify:true,...(format==='esm'?{banner:{js:'import { createRequire as __activityCreateRequire } from "node:module"; const require = __activityCreateRequire(import.meta.url);'}}:{})});
  files[`atividade/${name}.zip`]=zipSync({[filename]:result.outputFiles[0].contents,...(format==='cjs'?{'package.json':strToU8('{"type":"commonjs"}')}: {})});
}
for(const name of ['index.html','app.js','styles.css']){
  let source=await readFile(path.join(outer,'frontend',name),'utf8');
  if(name==='app.js')source=source.replace("url.searchParams.set('access_token', accessToken)","url.searchParams.set('token', accessToken)");
  files[`atividade/frontend/${name}`]=strToU8(source);
}
files['atividade/publicar.py']=new Uint8Array(await readFile(path.join(root,'scripts/cloudshell-activity.py')));
await mkdir(path.join(root,'output'),{recursive:true});
await writeFile(path.join(root,'output/atividade-08-09.zip'),zipSync(files));
console.log('Pacote pronto: output/atividade-08-09.zip');
