import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { localStore } from '../backend/local-store.mjs';
import { createService } from '../backend/service.mjs';
import { objectInput, today } from '../backend/domain.mjs';
const owner={id:'owner',name:'Pessoa que encontrou',email:'owner@example.invalid',admin:false};
const claimant={id:'claimant',name:'Solicitante',email:'claimant@example.invalid',admin:false};
const admin={id:'admin',name:'Administrador',admin:true};
const input={title:'Garrafa térmica verde',type:'found',category:'Acessórios',location:'Biblioteca',date:today(),description:'Garrafa encontrada em uma mesa da biblioteca.',imageKey:''};
async function setup(t){
  const testRoot=path.resolve(tmpdir());
  const dir=await mkdtemp(path.join(testRoot,'reencontra-test-'));
  t.after(()=>{
    if(path.dirname(path.resolve(dir))!==testRoot||!path.basename(dir).startsWith('reencontra-test-'))throw new Error('Unexpected test cleanup path');
    return rm(dir,{recursive:true,force:true});
  });
  const store=await localStore(dir);const service=createService(store,{async verify(){},async read(key){return `signed:${key}`;},async upload(){return {};}});
  const call=(method,pathname,data,user)=>service({method,pathname,data,user:user?{...user}:undefined});
  return {dir,store,call};
}
test('object validation rejects malformed dates, foreign images and unsupported categories',()=>{
  assert.throws(()=>objectInput({...input,date:'2026-02-31'},owner.id));
  assert.throws(()=>objectInput({...input,date:'2099-12-30'},owner.id));
  assert.throws(()=>objectInput({...input,imageKey:'objects/another-user/file.jpg'},owner.id));
  assert.throws(()=>objectInput({...input,category:'invalid'},owner.id));
});
test('writes require login; only owner and admin may edit; new objects persist on disk',async(t)=>{
  const f=await setup(t);
  await assert.rejects(f.call('POST','/api/items',input),{status:401});
  const {item}=await f.call('POST','/api/items',input,owner);
  await assert.rejects(f.call('PUT',`/api/items/${item.id}`,{...input,title:'Alterado indevidamente'},claimant),{status:403});
  await f.call('PUT',`/api/items/${item.id}`,{...input,title:'Garrafa verde revisada'},owner);
  const disk=await localStore(f.dir);assert.equal((await disk.get(`item#${item.id}`)).title,'Garrafa verde revisada');
  assert.equal((await f.call('GET','/api/items')).items.length,1);
});
test('request/approval/physical delivery is atomic and admin-only',async(t)=>{
  const {call,store}=await setup(t);
  const {item}=await call('POST','/api/items',input,owner);
  await assert.rejects(call('POST','/api/requests',{itemId:item.id,description:'Eu sou quem cadastrou o objeto.'},owner),{status:400});
  await call('POST','/api/requests',{itemId:item.id,description:'Minha garrafa tem um adesivo azul embaixo.'},claimant);
  const r=(await call('GET','/api/requests',{},claimant)).requests[0];
  assert.equal((await store.get(`item#${item.id}`)).status,'requested');
  assert.equal((await call('GET','/api/requests',{},owner)).requests.length,0);
  await assert.rejects(call('PATCH',`/api/requests/${r.id}`,{action:'approve'},claimant),{status:403});
  await call('PATCH',`/api/requests/${r.id}`,{action:'approve'},admin);
  assert.equal((await store.get(`item#${item.id}`)).status,'awaiting_return');
  await assert.rejects(call('PATCH',`/api/requests/${r.id}`,{action:'approve'},admin),{status:409});
  await call('PATCH',`/api/requests/${r.id}`,{action:'complete'},admin);
  assert.equal((await store.get(`item#${item.id}`)).status,'returned');
  assert.equal((await store.get(`request#${r.id}`)).status,'completed');
});
test('concurrent claims cannot reserve the same object twice',async(t)=>{
  const {call,store}=await setup(t);const {item}=await call('POST','/api/items',input,owner);
  const data={itemId:item.id,description:'Detalhes para confirmar a propriedade.'};
  const results=await Promise.allSettled([call('POST','/api/requests',data,claimant),call('POST','/api/requests',data,{...claimant,id:'another'})]);
  assert.equal(results.filter((r)=>r.status==='fulfilled').length,1);assert.equal((await store.list('request')).length,1);
});
test('rejecting or cancelling releases the object for a new request',async(t)=>{
  const {call,store}=await setup(t);const {item}=await call('POST','/api/items',input,owner);
  const data={itemId:item.id,description:'Tenho detalhes exclusivos deste objeto.'};
  await call('POST','/api/requests',data,claimant);let r=(await call('GET','/api/requests',{},claimant)).requests[0];
  await assert.rejects(call('DELETE',`/api/items/${item.id}`,{},owner),{status:409});
  await call('PATCH',`/api/requests/${r.id}`,{action:'cancel'},claimant);assert.equal((await store.get(`item#${item.id}`)).status,'available');
  await call('POST','/api/requests',data,claimant);r=(await call('GET','/api/requests',{},claimant)).requests.find((r)=>r.status==='pending');
  await call('PATCH',`/api/requests/${r.id}`,{action:'reject'},admin);assert.equal((await store.get(`item#${item.id}`)).status,'available');
});
test('academic profile cannot grant admin permissions, blocked accounts are denied',async(t)=>{
  const {call}=await setup(t);await call('GET','/api/me',{},claimant);
  await call('PUT','/api/me',{name:'Novo nome',type:'Docente',registration:'123',admin:true},claimant);
  assert.equal((await call('GET','/api/me',{},claimant)).user.admin,false);
  await assert.rejects(call('GET','/api/users',{},claimant),{status:403});
  await call('PATCH','/api/users/claimant',{status:'blocked'},admin);
  await assert.rejects(call('POST','/api/items',input,claimant),{status:403});
});
test('removed objects disappear from the public catalogue',async(t)=>{
  const {call}=await setup(t);const {item}=await call('POST','/api/items',input,owner);
  await call('DELETE',`/api/items/${item.id}`,{},owner);
  assert.equal((await call('GET','/api/items')).items.length,0);
});
