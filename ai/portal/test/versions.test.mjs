import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,symlink,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {ProjectVersions} from '../versions.mjs';
import {ConversationHistory} from '../history.mjs';

test('Git snapshots preserve old source, framework, saved place and deletions; unchanged saves deduplicate',async t=>{
 const root=await mkdtemp(join(tmpdir(),'fjordly-versions-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const project={id:'test-world',name:'Test',owner:'administrator'};
 const source=join(root,'projects','Test');await mkdir(join(source,'src'),{recursive:true});await mkdir(join(root,'framework'));
 await writeFile(join(source,'src','Main.server.luau'),'print("before")');await writeFile(join(source,'Test.rbxlx'),'<roblox/>');
 await writeFile(join(root,'framework','Shared.luau'),'return {}');await writeFile(join(source,'.env'),'SECRET');
 const versions=new ProjectVersions({data:join(root,'private'),workspace:root,bindings:{'test-world':'Test'},commitSources:true});
 const first=await versions.capture(project,{actor:'Administrator'});assert.equal(first.created,true);assert.equal(first.versions.length,1);
 assert.equal(await versions.git(source,['remote']),'');
 assert.deepEqual((await versions.git(source,['ls-tree','-r','--name-only',first.sourceRevision])).trim().split('\n'),['src/Main.server.luau']);
 assert.equal((await versions.capture(project)).created,false);
 await writeFile(join(source,'src','Main.server.luau'),'print("after")');
 const second=await versions.capture(project);assert.equal(second.versions.length,2);assert.notEqual(second.version.id,first.version.id);
 assert.notEqual(second.sourceRevision,first.sourceRevision);
 assert.equal(await versions.git(source,['show',second.sourceRevision+':src/Main.server.luau']),'print("after")');
 const repo=versions.repo(project.id);
 assert.equal(await versions.git(repo,['show',first.version.id+':content/projects/Test/src/Main.server.luau']),'print("before")');
 assert.equal((await versions.git(repo,['ls-tree','-r','--name-only','HEAD'])).includes('.env'),false);
 const zip=await versions.archive(project,first.version.id);const zipPath=join(root,'old.zip');await writeFile(zipPath,zip);
 assert.equal(execFileSync('/usr/bin/unzip',['-p',zipPath,'projects/Test/src/Main.server.luau'],{encoding:'utf8'}),'print("before")');
 await rm(join(source,'src','Main.server.luau'));assert.equal((await versions.capture(project)).created,true);
 assert.equal(await versions.git(repo,['show',second.version.id+':content/projects/Test/src/Main.server.luau']),'print("after")');
 await assert.rejects(()=>versions.archive(project,'HEAD'));
 const other={id:'other',name:'Other'};await versions.capture(other);await assert.rejects(()=>versions.archive(other,first.version.id));
 await symlink('/etc/passwd',join(source,'leak.luau'));await assert.rejects(()=>versions.capture(project),/Symbolske/);
 assert.equal((await versions.list(project)).versions.length,3);
 const before=versions.capture(other);await assert.rejects(()=>versions.capture(other),/allerede/);await before;
});

test('Conversation journal survives restarts, keeps revisions and never stores raw thread events',async t=>{
 const root=await mkdtemp(join(tmpdir(),'fjordly-history-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const c={id:'c1',projectId:'p1',title:'Question',status:'working',threadId:'PRIVATE_INTERNAL',messages:[{id:'m1',role:'user',authorId:'playera',text:'My idea'}]};
 const history=new ConversationHistory(root);history.record([c]);history.record([c]);assert.equal(history.events('p1').length,1);
 c.messages.push({id:'m2',role:'assistant',text:'Answer'});c.status='completed';c.beforeVersion='abc';history.record([c]);
 const restarted=new ConversationHistory(root);restarted.record([c]);assert.equal(restarted.events('p1').length,2);
 assert.equal(restarted.events('p1')[0].conversation.messages.length,1);assert.equal(restarted.events('p1')[1].conversation.beforeVersion,'abc');
 assert.equal((await readFile(join(root,'history','p1.jsonl'),'utf8')).includes('PRIVATE_INTERNAL'),false);
 assert.deepEqual(restarted.events('p2'),[]);assert.throws(()=>history.events('../other'));
});
