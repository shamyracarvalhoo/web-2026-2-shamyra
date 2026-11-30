import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { zipSync } from 'fflate';
const root=fileURLToPath(new URL('../',import.meta.url));
const files={};
async function collect(relative){
  for(const entry of await readdir(path.join(root,relative),{withFileTypes:true})){
    const name=relative?`${relative}/${entry.name}`:entry.name;
    if(entry.isDirectory())await collect(name);
    else if(entry.name!=='config.local.js')files[`web-2026-2-shamyra/${name}`]=new Uint8Array(await readFile(path.join(root,name)));
  }
}
for(const directory of ['frontend','backend','scripts','tests','infrastructure','strands-agent'])await collect(directory);
for(const file of ['package.json','package-lock.json','.gitignore','deploy.example.json','README.md'])files[`web-2026-2-shamyra/${file}`]=new Uint8Array(await readFile(path.join(root,file)));
await mkdir(path.join(root,'output'),{recursive:true});
await writeFile(path.join(root,'output/reencontra-fonte.zip'),zipSync(files));
console.log('Código-fonte exportado em output/reencontra-fonte.zip, sem credenciais nem dados locais.');
