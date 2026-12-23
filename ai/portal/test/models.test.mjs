import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {CodexBridge} from '../codex.mjs';
import {selectModel} from '../models.mjs';
test('Model selection uses actual catalog, checks role and image support, and preserves default',()=>{
 const catalog=[{model:'text-only',effort:'low',modalities:['text']}],admin={role:'admin'};
 assert.deepEqual(selectModel(undefined,admin,catalog),{});
 assert.deepEqual(selectModel('text-only',admin,catalog),{model:'text-only',effort:'low'});
 assert.throws(()=>selectModel('unknown',admin,catalog));
 assert.throws(()=>selectModel('text-only',{role:'member'},catalog));
 assert.throws(()=>selectModel('text-only',admin,catalog,true));
});
test('Catalog and model override reach resumed thread and turn without global config writes',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'fjordly-model-')),trace=join(dir,'trace');
 const oldPath=process.env.PATH;process.env.PATH=dirname(process.execPath)+':'+oldPath;
 const before=process.env.FAKE_CODEX_TRACE;process.env.FAKE_CODEX_TRACE=trace;
 const bridge=new CodexBridge({binary:resolve('ai/portal/test/fake-codex.mjs'),cwd:dir});
 try{
  await bridge.start();const models=await bridge.models();assert.equal(models[0].model,'fixture-model');
  const selection=selectModel(models[0].model,{role:'admin'},models,true);
  await bridge.thread('existing','test',dir,selection);await bridge.send('existing','test',[],selection);
  const calls=readFileSync(trace,'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(calls.find(x=>x.method==='thread/resume').params.model,'fixture-model');
  assert.equal(calls.find(x=>x.method==='turn/start').params.effort,'medium');
  assert.equal(calls.some(x=>x.method.startsWith('config/')),false);
 }finally{bridge.close();process.env.PATH=oldPath;if(before===undefined)delete process.env.FAKE_CODEX_TRACE;else process.env.FAKE_CODEX_TRACE=before;rmSync(dir,{recursive:true,force:true});}
});
