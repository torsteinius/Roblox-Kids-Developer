import test from 'node:test';
import assert from 'node:assert/strict';
import {StudioRemote,validInput,loadStudioConfig} from '../studio-remote.mjs';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as pause} from 'node:timers/promises';
import {PortalAuth} from '../auth.mjs';

test('Studio is off by default and cannot select an arbitrary remote endpoint',t=>{
 const data=mkdtempSync(join(tmpdir(),'studio-config-'));t.after(()=>rmSync(data,{recursive:true,force:true}));
 assert.equal(loadStudioConfig(data),null);
 for(const socketPath of ['/tmp/anything','https://example.org','/Users/Shared/FjordlyStudio-../bridge.sock']){
  writeFileSync(join(data,'studio-remote.json'),JSON.stringify({enabled:true,projectId:'shared-world',socketPath}));assert.equal(loadStudioConfig(data),null);
 }
 writeFileSync(join(data,'studio-remote.json'),JSON.stringify({enabled:true,projectId:'shared-world',socketPath:'/Users/Shared/FjordlyStudio-fjordlystudio/bridge.sock'}));assert.ok(loadStudioConfig(data));
});
test('Studio lease excludes other tabs, users, projects, and expires on disconnect',async()=>{
 let now=0,calls=[];const remote=new StudioRemote({projectId:'one'},{now:()=>now,call:async(_c,command)=>{calls.push(command);return {ok:true,ready:true,jpeg:Buffer.from([255,216,255,217]).toString('base64'),controllable:true};}});
 const first=await remote.open('one','admin');
 await assert.rejects(remote.open('one','admin'),/annen fane/);
 for(const [project,user,lease] of [['two','admin',first.lease],['one','member',first.lease],['one','admin','wrong']])await assert.rejects(remote.frame(project,user,lease));
 assert.equal((await remote.frame('one','admin',first.lease)).controllable,true);
 await assert.rejects(remote.input('one','admin',first.lease,[{type:'key',code:'KeyQ',down:true,meta:true}]));
 await remote.input('one','admin',first.lease,[{type:'key',code:'KeyW',down:true}]);
 now=13000;await assert.rejects(remote.frame('one','admin',first.lease));
 const second=await remote.open('one','admin');assert.notEqual(second.lease,first.lease);
 await assert.rejects(remote.close('one','admin',first.lease));
 await remote.close('one','admin',second.lease);assert.equal(remote.lease,null);
 assert.deepEqual(calls.filter(x=>['start','stop'].includes(x)),['stop','start','stop','start','stop']);
});
test('Concurrent opens cannot acquire two Studio controllers',async()=>{
 let unblock;const gate=new Promise(r=>unblock=r);
 const remote=new StudioRemote({projectId:'one'},{call:async()=>{await gate;return {ok:true};}});
 const first=remote.open('one','a');await assert.rejects(remote.open('one','a'));unblock();await first;
});
test('Input accepts bounded Studio gestures but rejects system shortcuts and arbitrary commands',()=>{
 for(const e of [{type:'release'},{type:'key',code:'KeyW',down:true},{type:'pointer',action:'down',button:0,x:.5,y:1},{type:'wheel',delta:-100}])assert.ok(validInput(e));
 for(const e of [null,{type:'exec',command:'anything'},{type:'key',code:'MetaLeft',down:true},{type:'key',code:'KeyA',down:true,ctrl:true},{type:'pointer',action:'down',button:0,x:NaN,y:0},{type:'pointer',action:'down',button:0,x:2,y:0},{type:'wheel',delta:101}])assert.equal(validInput(e),false);
});
test('Studio HTTP is authenticated, admin-only, project-bound and requires CSRF',async t=>{
 const data=mkdtempSync(join(tmpdir(),'fjordly-studio-test-'));
 const auth=new PortalAuth(data,'Test');const member=auth.issue(auth.users.find(u=>u.id==='playera')).split(';')[0];
 const child=spawn(process.execPath,['ai/portal/server.mjs'],{env:{...process.env,PORTAL_PORT:'34882',PORTAL_HOST:'127.0.0.1',PORTAL_ACCESS_KEY:'fixture-studio-admin',PORTAL_OWNER:'Test',PORTAL_DATA:data,PORTAL_CODEX:resolve('ai/portal/test/fake-codex.mjs'),PATH:dirname(process.execPath)+':'+process.env.PATH},stdio:'ignore'});
 t.after(async()=>{child.kill();await once(child,'exit');rmSync(data,{recursive:true,force:true});});
 const base='http://127.0.0.1:34882',headers={Cookie:'fjordly_access=fixture-studio-admin'};
 let state;for(let i=0;i<80;i++){try{const r=await fetch(base+'/api/state',{headers});if(r.ok){state=await r.json();break;}}catch{}await pause(50);}assert.ok(state);
 assert.equal((await fetch(base+'/studio',{redirect:'manual'})).status,303);
 assert.equal((await fetch(base+'/api/projects/shared-world/studio/status')).status,401);
 for(const path of ['/studio','/studio.js','/api/projects/shared-world/studio/status','/api/projects/shared-world/studio/frame'])assert.equal((await fetch(base+path,{headers:{Cookie:member}})).status,403);
 assert.match(await (await fetch(base+'/studio',{headers})).text(),/Lukk tilkoblingen/);
 const status=await (await fetch(base+'/api/projects/shared-world/studio/status',{headers})).json();assert.equal(status.ready,false);assert.equal(status.configured,false);
 assert.equal((await fetch(base+'/api/projects/unknown/studio/status',{headers})).status,404);
 assert.equal((await fetch(base+'/api/projects/shared-world/studio/open',{method:'POST',headers,body:'{}'})).status,403);
 assert.equal((await fetch(base+'/api/projects/shared-world/studio/open',{method:'POST',headers:{...headers,'X-Portal-Token':state.csrf},body:'{}'})).status,409);
 assert.equal((await fetch(base+'/api/projects/shared-world/studio/status',{headers:{...headers,Origin:'https://example.org'}})).status,403);
 assert.equal((await fetch(base+'/api/projects/shared-world/studio/frame',{headers:{...headers,'X-Studio-Lease':'invented'}})).status,409);
});
