import test from 'node:test';
import assert from 'node:assert/strict';
import {assess,parseAssessment,contextFor,ClassificationQueue} from '../classifier.mjs';
const value=(confidence,kind='meta')=>({kind,confidence,summary:'En kort vurdering.'});
const run=(first,role='admin',second=value(.95))=>assess({input:'test',actor:{role},localModel:'local',fallbackModel:'small',local:async()=>first,fallback:async()=>second});
test('80% boundary: confident local decisions stay local, below threshold uses fallback',async()=>{
 const a=await run(value(.8));assert.equal(a.source,'local');assert.equal(a.kind,'meta');
 const b=await run(value(.799));assert.equal(b.source,'codex');assert.equal(b.local.confidence,.799);
 assert.equal((await run(value(.7),'admin',value(.79))).kind,'pending');
});
test('Member messages never invoke subscription and failures remain pending',async()=>{
 const a=await assess({input:'x',actor:{role:'member'},local:async()=>value(.2),fallbackModel:'small',fallback:()=>{throw Error('Must not run');}});assert.equal(a.status,'review-needed');
 const b=await assess({actor:{role:'admin'},local:async()=>{throw Error('offline');},fallback:()=>{throw Error('must not run');}});assert.equal(b.kind,'pending');assert.equal(b.confidence,null);
});
test('Assessment strictly validates categories, finite probabilities and summaries',()=>{
 for(const x of [{...value(.9),confidence:'90%'},value(80),value(-1),value(.9,'coded'),{...value(.9),summary:'x'.repeat(161)}])assert.throws(()=>parseAssessment(JSON.stringify(x)));
 assert.equal(parseAssessment(JSON.stringify(value(.9))).kind,'meta');
});
test('Context contains only this message and earlier bounded conversation text',()=>{
 const m=[{id:'1',role:'user',text:'before'},{id:'2',role:'user',text:'now'},{id:'3',role:'assistant',text:'future'}];const c=JSON.parse(contextFor(m,m[1]));assert.equal(c.context.length,1);assert.equal(c.message.text,'now');assert.ok(!JSON.stringify(c).includes('future'));
});
test('Local classification is serialized',async()=>{
 const queue=new ClassificationQueue();let active=0,max=0;
 await Promise.all([1,2,3].map(()=>queue.run(async()=>{active++;max=Math.max(max,active);await new Promise(r=>setTimeout(r,10));active--;})));assert.equal(max,1);
});
