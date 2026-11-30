import { mkdir, rm, cp, writeFile, readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { build } from 'esbuild';
import { zipSync, strToU8 } from 'fflate';
import { template } from '../infrastructure/template.mjs';
export const root=fileURLToPath(new URL('../',import.meta.url));
export async function buildProject(){
  const output=path.resolve(root,'dist');
  if(path.dirname(output)!==path.resolve(root))throw new Error('Unexpected build output path');
  await rm(output,{recursive:true,force:true});await mkdir(path.join(root,'.build'),{recursive:true});
  await cp(path.join(root,'frontend'),path.join(root,'dist'),{recursive:true,filter:(source)=>!source.endsWith('config.local.js')});
  const siteFiles={};
  for(const entry of await readdir(output,{recursive:true,withFileTypes:true})){
    if(!entry.isFile())continue;
    const filename=path.join(entry.parentPath,entry.name);
    const key=path.relative(output,filename).split(path.sep).join('/');
    siteFiles[key]=new Uint8Array(await readFile(filename));
  }
  await writeFile(path.join(root,'.build/site.zip'),zipSync(siteFiles));
  const zip={'package.json':strToU8('{"type":"commonjs"}')};
  for(const name of ['authorizer','handler','server']){
    const result=await build({entryPoints:[path.join(root,`backend/${name}.mjs`)],bundle:true,platform:'node',target:'node22',format:'cjs',write:false,minify:true,external:['@aws-sdk/client-lambda']});
    if(name==='server')await writeFile(path.join(root,'.build/api.cjs'),result.outputFiles[0].contents);else zip[`${name}.js`]=result.outputFiles[0].contents;
  }
  await writeFile(path.join(root,'.build/lambda.zip'),zipSync(zip));await writeFile(path.join(root,'.build/template.json'),JSON.stringify(template,null,2));
  console.log('Frontend, API EC2, Lambdas e infraestrutura gerados.');
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await buildProject();
