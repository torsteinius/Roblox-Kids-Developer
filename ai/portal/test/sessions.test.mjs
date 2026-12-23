import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {PortalAuth} from '../auth.mjs';
test('Sessions survive restart without extending expiry; logout and password setup revoke them',t=>{
 const root=mkdtempSync(join(tmpdir(),'fjordly-sessions-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 let auth=new PortalAuth(root,'Test');const user=auth.users.find(u=>u.id==='playera');
 const cookie=auth.issue(user).split(';')[0],req={headers:{cookie}},rawToken=cookie.split('=')[1];
 const path=join(root,'sessions.json'),original=JSON.parse(readFileSync(path));
 assert.equal(statSync(path).mode&0o777,0o600);assert.equal(readFileSync(path,'utf8').includes(rawToken),false);
 auth=new PortalAuth(root,'Test');assert.equal(auth.authenticate(req).id,'playera');assert.equal(JSON.parse(readFileSync(path))[0][1].expires,original[0][1].expires);
 auth.logout(req);auth=new PortalAuth(root,'Test');assert.equal(auth.authenticate(req),null);
 const expiredCookie=auth.issue(auth.users[0]).split(';')[0];const records=JSON.parse(readFileSync(path));for(const [,s]of records)s.expires=Date.now()-1;writeFileSync(path,JSON.stringify(records));
 auth=new PortalAuth(root,'Test');assert.equal(auth.authenticate({headers:{cookie:expiredCookie}}),null);assert.deepEqual(JSON.parse(readFileSync(path)),[]);
 const member=auth.users.find(u=>u.id==='playerb'),oldCookie=auth.issue(member).split(';')[0];
 auth.setup({username:member.id,token:member.setupToken,password:'only for test account'},'test');auth=new PortalAuth(root,'Test');assert.equal(auth.authenticate({headers:{cookie:oldCookie}}),null);
});
