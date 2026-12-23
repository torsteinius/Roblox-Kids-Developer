import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as pause} from 'node:timers/promises';
import {PreviewStore} from '../preview.mjs';
import {PortalAuth} from '../auth.mjs';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
test('Preview has one capture globally, keeps stale frame, and persists only the matched project',async t=>{
 const data=mkdtempSync(join(tmpdir(),'fjordly-preview-'));t.after(()=>rmSync(data,{recursive:true,force:true}));
 let now=100000,pending,calls=[];
 const bindings={alpha:{place:'Example-A.rbxlx'},beta:{place:'Example-B.rbxlx'}};
 const store=new PreviewStore({data,bindings,now:()=>now,capture:place=>{calls.push(place);return new Promise(resolve=>pending=resolve);}});
 assert.equal(store.status('unknown').state,'unlinked');assert.equal(calls.length,0);
 assert.equal(store.status('alpha').state,'loading');store.status('alpha');store.status('beta');assert.deepEqual(calls,['Example-A.rbxlx']);
 pending({ok:true,data:png.toString('base64'),mime:'image/png',mode:'Edit'});await pause(0);
 assert.equal(store.status('alpha').state,'live');assert.deepEqual(store.image('alpha'),png);assert.equal(store.image('beta'),undefined);
 now+=10001;store.status('alpha');assert.equal(calls.length,2);pending({ok:false,reason:'not_open'});await pause(0);
 assert.equal(store.status('alpha').state,'stale');assert.deepEqual(store.image('alpha'),png);assert.equal(store.status('alpha').updatedAt,new Date(100000).toISOString());
 const restarted=new PreviewStore({data,bindings,now:()=>now,capture:async()=>({ok:false,reason:'capture_failed'})});
 assert.deepEqual(restarted.image('alpha'),png);assert.equal(restarted.image('beta'),undefined);
 store.close();now+=100000;store.status('alpha');assert.equal(calls.length,2);
 restarted.close();
});
test('Invalid screenshot leaves prior frame intact',async t=>{
 const data=mkdtempSync(join(tmpdir(),'fjordly-preview-invalid-'));t.after(()=>rmSync(data,{recursive:true,force:true}));
 const seed=join(data,'seed.png');writeFileSync(seed,png);
 const store=new PreviewStore({data,bindings:{alpha:{place:'Example-A.rbxlx',seed}},capture:async()=>({ok:true,mime:'image/png',data:Buffer.from('not png').toString('base64')})});
 store.status('alpha');await pause(0);assert.equal(store.status('alpha').state,'stale');assert.deepEqual(store.image('alpha'),png);store.close();
});
test('Preview HTTP requires login and project permission for both status and images',async t=>{
 const data=mkdtempSync(join(tmpdir(),'fjordly-preview-http-'));const seed=join(data,'seed.png');writeFileSync(seed,png);
 writeFileSync(join(data,'preview-bindings.json'),JSON.stringify({'playera-world':{place:'Example-B.rbxlx',seed}}));
 const auth=new PortalAuth(data,'Test');
 const playera=auth.issue(auth.users.find(u=>u.id==='playera')).split(';')[0];const playerb=auth.issue(auth.users.find(u=>u.id==='playerb')).split(';')[0];
 const child=spawn(process.execPath,['ai/portal/server.mjs'],{env:{...process.env,PORTAL_PORT:'34881',PORTAL_HOST:'127.0.0.1',PORTAL_ACCESS_KEY:'fixture-preview',PORTAL_OWNER:'Test',PORTAL_DATA:data,PORTAL_CODEX:resolve('ai/portal/test/fake-codex.mjs'),PATH:dirname(process.execPath)+':'+process.env.PATH},stdio:'ignore'});
 t.after(async()=>{child.kill();await once(child,'exit');rmSync(data,{recursive:true,force:true});});
 const base='http://127.0.0.1:34881';const as=cookie=>({headers:{Cookie:cookie}});
 let ready=false;for(let i=0;i<60;i++){try{ready=(await fetch(base+'/api/state',as(playera))).ok;if(ready)break;}catch{}await pause(50);}assert.ok(ready);
 for(const suffix of ['','/image']){
  assert.equal((await fetch(base+'/api/projects/playera-world/preview'+suffix)).status,401);
  assert.equal((await fetch(base+'/api/projects/playera-world/preview'+suffix,as(playerb))).status,404);
  assert.equal((await fetch(base+'/api/projects/missing/preview'+suffix,as(playera))).status,404);
 }
 for(const cookie of [playera,'fjordly_access=fixture-preview']){
  const res=await fetch(base+'/api/projects/playera-world/preview/image',as(cookie));assert.equal(res.status,200);assert.deepEqual(Buffer.from(await res.arrayBuffer()),png);
 }
 assert.equal((await (await fetch(base+'/api/projects/shared-world/preview',as(playera))).json()).state,'unlinked');
 assert.equal((await fetch(base+'/api/projects/playera-world/preview/image',{headers:{Cookie:playera,Origin:'https://example.org'}})).status,403);
 assert.equal((await fetch(base+'/api/projects/playera-world/preview/image?path=/etc/passwd',as(playera))).headers.get('content-type'),'image/png');
 assert.equal((await fetch(base+'/api/projects/playera-world/preview',{method:'POST',headers:{Cookie:playera}})).status,403);
});
