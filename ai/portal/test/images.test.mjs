import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync,readFileSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {ImageStore} from '../images.mjs';
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jGZkAAAAASUVORK5CYII=';
test('Images are persisted, authorized per project and sent as native Codex image input',async t=>{
 const base='http://127.0.0.1:34878',data=mkdtempSync(join(tmpdir(),'fjordly-images-')),trace=join(data,'trace.jsonl');
 const child=spawn(process.execPath,['ai/portal/server.mjs'],{env:{...process.env,PORTAL_HOST:'127.0.0.1',PORTAL_PORT:'34878',PORTAL_ACCESS_KEY:'fixture-admin',PORTAL_DATA:data,PORTAL_CODEX:resolve('ai/portal/test/fake-codex.mjs'),FAKE_CODEX_TRACE:trace,PATH:dirname(process.execPath)+':'+process.env.PATH},stdio:'ignore'});
 t.after(async()=>{child.kill();await once(child,'exit');rmSync(data,{recursive:true,force:true});});
 const admin='fjordly_access=fixture-admin';
 const get=(path,cookie=admin)=>fetch(base+path,{headers:{Cookie:cookie}});
 let state;for(let i=0;i<60;i++){try{state=await(await get('/api/state')).json();if(state.ready)break;}catch{}await pause(50);}
 assert.equal(state.ready,true);
 const post=(path,body,cookie=admin,token=state.csrf)=>fetch(base+path,{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json','X-Portal-Token':token},body:JSON.stringify(body)});
 const accounts=await(await get('/api/accounts')).json(),cookies={};
 for(const name of ['playera','playerb']){const a=accounts.users.find(a=>a.id===name);const r=await post('/api/setup',{username:name,password:'test-only password',token:new URL(a.setupPath,base).searchParams.get('token')},'');assert.equal(r.status,200);cookies[name]=r.headers.getSetCookie()[0].split(';')[0];}
 const upload={projectId:'playera-world',name:'../../reference.png',dataUrl:'data:image/png;base64,'+png};
 assert.equal((await post('/api/images',upload,'')).status,401);
 assert.equal((await post('/api/images',upload,cookies['playera'],'wrong')).status,403);
 assert.equal((await post('/api/images',upload,cookies['playerb'])).status,404);
 assert.equal((await post('/api/images',{...upload,dataUrl:'https://example.com/a.png'},cookies['playera'])).status,400);
 assert.equal((await post('/api/images',{...upload,dataUrl:'data:image/svg+xml;base64,PHN2Zz4='},cookies['playera'])).status,400);
 assert.equal((await post('/api/images',{...upload,dataUrl:'data:image/jpeg;base64,'+png},cookies['playera'])).status,400);
 assert.equal((await post('/api/images',{...upload,dataUrl:'data:image/png;base64,'+'A'.repeat(12*1024*1024)},cookies['playera'])).status,400);
 const r=await post('/api/images',upload,cookies['playera']);assert.equal(r.status,201);const {image}=await r.json();assert.equal(image.path,undefined);assert.equal(image.name.includes('/'),false);
 assert.equal((await get(image.url,'')).status,401);assert.equal((await get(image.url,cookies['playerb'])).status,404);
 const bytes=await get(image.url,cookies['playera']);assert.equal(bytes.headers.get('content-type'),'image/png');assert.deepEqual(Buffer.from(await bytes.arrayBuffer()),Buffer.from(png,'base64'));
 const store=new ImageStore(data);assert.equal(store.get(image.id).projectId,'playera-world');assert.equal(statSync(store.path(store.get(image.id))).mode&0o777,0o600);
 assert.equal((await post('/api/messages',{projectId:'playerb-world',text:'cross-project',imageIds:[image.id]})).status,400);
 assert.equal((await post('/api/messages',{projectId:'playera-world',text:'too many',imageIds:Array(5).fill(image.id)})).status,400);
 const idea=await post('/api/messages',{projectId:'playera-world',text:'',imageIds:[image.id]},cookies['playera']);assert.equal(idea.status,202);const conversationId=(await idea.json()).conversationId;
 let snapshot=await(await get('/api/state',cookies['playera'])).json();const draft=snapshot.conversations.find(c=>c.id===conversationId);assert.equal(draft.status,'draft');assert.equal(draft.messages[0].images[0].id,image.id);
 assert.equal(readFileSync(trace,'utf8').includes('localImage'),false);
 const privateView=await(await get('/api/state',cookies['playerb'])).text();assert.equal(privateView.includes(image.id),false);
 const answer=await post('/api/messages',{projectId:'playera-world',conversationId,text:'Review this image',imageIds:[image.id]});assert.equal(answer.status,202);
 for(let i=0;i<100;i++){const state=await(await get('/api/state')).json();if(state.conversations.find(c=>c.id===conversationId)?.status==='completed')break;await pause(30);}
 const calls=readFileSync(trace,'utf8').trim().split('\n').map(JSON.parse),turn=calls.find(c=>c.method==='turn/start');assert.equal(turn.params.input[1].type,'localImage');assert.equal(turn.params.input[1].path,store.path(store.get(image.id)));
 snapshot=await(await get('/api/state')).json();assert.equal(snapshot.conversations.find(c=>c.id===conversationId).status,'completed');
});
