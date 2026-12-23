import test from 'node:test';
import http from 'node:http';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
test('Remote-access mode requires the private link and issues an HttpOnly cookie',async t=>{
 const base='http://127.0.0.1:34875', key='integration-test-only';
 const data=mkdtempSync(join(tmpdir(),'fjordly-access-test-'));
 const child=spawn(process.execPath,['ai/portal/server.mjs'],{env:{...process.env,PORTAL_HOST:'127.0.0.1',PORTAL_PORT:'34875',PORTAL_ACCESS_KEY:key,PORTAL_OWNER:'Testbruker',PORTAL_DATA:data,PORTAL_CODEX:resolve('ai/portal/test/fake-codex.mjs'),PATH:dirname(process.execPath)+':'+process.env.PATH},stdio:'ignore'});
 t.after(async()=>{child.kill();await once(child,'exit');rmSync(data,{recursive:true,force:true});});
 let r;for(let i=0;i<50;i++){try{r=await fetch(base+'/api/state');break;}catch{await pause(50);}}
 assert.equal(r.status,401);
 assert.equal((await fetch(base+'/api/events')).status,401);
 assert.equal((await fetch(base+'/connect?key=wrong',{redirect:'manual'})).status,403);
 r=await new Promise((resolve,reject)=>{const q=http.get(base+'/connect?key='+key,{headers:{'Sec-Fetch-Site':'cross-site','Sec-Fetch-Mode':'navigate','Sec-Fetch-Dest':'document'}},res=>{res.resume();resolve({status:res.statusCode,headers:new Headers(Object.entries(res.headers).map(([k,v])=>[k,Array.isArray(v)?v.join(';'):v]))});});q.on('error',reject);});
 assert.equal(r.status,303);assert.equal(r.headers.get('location'),'/');
 const setCookie=r.headers.get('set-cookie');assert.match(setCookie,/HttpOnly/);assert.match(setCookie,/SameSite=Strict/);
 const headers={Cookie:setCookie.split(';')[0]};
 assert.equal((await fetch(base+'/api/state',{headers})).status,200);
 assert.equal((await fetch(base+'/api/state',{headers:{...headers,Origin:'https://evil.invalid'}})).status,403);
});
