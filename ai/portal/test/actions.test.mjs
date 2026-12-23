import test from 'node:test';
import assert from 'node:assert/strict';
import {addAction,codeAction,receiveAction,publicAction,summarizeAction,assistantSummary,setActionKind,classifyAction} from '../actions.mjs';
test('Actions deduplicate messages and track delivery by user and exact revision',()=>{
 const saved={actions:[]},c={id:'c',projectId:'p'},m={id:'m',text:'Build a house',author:'Spiller A',authorId:'playera',at:new Date().toISOString()};
 const a=addAction(saved,c,m),playera={id:'playera'},playerb={id:'playerb'},admin={id:'administrator',role:'admin'};
 assert.equal(addAction(saved,c,m),a);assert.equal(saved.actions.length,1);assert.equal(publicAction(a,playera).status,null);setActionKind(a,'action',admin);
 codeAction(a,'one',admin);assert.equal(publicAction(a,playera).status,'coded');
 receiveAction(a,'one',playera);assert.equal(publicAction(a,playera).status,'received');assert.equal(publicAction(a,playerb).status,'coded');
 assert.equal(publicAction(a,playerb).receipts.length,0);assert.equal(publicAction(a,playerb).events.some(e=>e.type==='received'),false);
 receiveAction(a,'one',playera);assert.equal(a.receipts.length,1);
 codeAction(a,'two',admin);assert.equal(publicAction(a,playera).status,'coded');assert.throws(()=>receiveAction(a,'one',playera));
 codeAction(a,null,admin);assert.equal(publicAction(a,playera).status,'saved');assert.equal(a.receipts.length,1);
});

test('Short understanding preserves original idea and never changes implementation status',()=>{
 const a=addAction({actions:[]},{id:'c',projectId:'p'},{id:'m',text:'Original idea',authorId:'administrator',at:'now'});
 summarizeAction(a,'Lag en dobbelgarasje med to biler.','codex');
 assert.equal(a.text,'Original idea');assert.equal(a.revision,null);assert.equal(a.summary,'Lag en dobbelgarasje med to biler.');
 assert.equal(assistantSummary('Kort forståelse: Lag en hund.\nMer tekst.'),'Lag en hund.');
 assert.equal(assistantSummary('Et vanlig svar uten oppsummering.'),null);
 assert.throws(()=>summarizeAction(a,'x'.repeat(161),'codex'));
});

test('Meta notes have separate workflow status and preserve history when reclassified',()=>{
 const actor={id:'administrator',role:'admin'},a=addAction({actions:[]},{id:'c',projectId:'p'},{id:'m',text:'Plan the work',authorId:actor.id});
 setActionKind(a,'action',actor);codeAction(a,'v1',actor);setActionKind(a,'meta',actor);
 assert.equal(publicAction(a,actor).status,'meta-received');assert.equal(a.revision,null);
 assert.throws(()=>codeAction(a,'v2',actor));assert.throws(()=>receiveAction(a,'v1',actor));
 assert.ok(a.events.some(e=>e.type==='coded'));
 setActionKind(a,'action',actor);assert.equal(publicAction(a,actor).status,'saved');
});

test('LLM classification is explicit, uncertain output stays pending, and meta cannot become coded',()=>{
 const create=()=>addAction({actions:[]},{id:'c',projectId:'p'},{id:'m',text:'Please code all ideas',authorId:'administrator'});
 const a=create();assert.equal(a.kind,'pending');assert.equal(classifyAction(a,'Ordinary reply'),false);
 assert.equal(classifyAction(a,'Type: uavklart'),false);assert.equal(a.kind,'pending');
 assert.equal(classifyAction(a,'Kort forståelse: Utfør tidligere ideer.\nType: metatanke\nSvar.'),true);
 assert.equal(a.kind,'meta');assert.equal(a.classifiedBy,'codex');assert.equal(publicAction(a,{id:'administrator'}).status,'meta-received');
 assert.throws(()=>codeAction(a,'v1',{id:'administrator'}));
 const b=create();classifyAction(b,'Type: spillendring');assert.equal(publicAction(b,{id:'administrator'}).status,'saved');
});

 test('Legacy ideas remain available to worker exactly as in the action list',async()=>{
 const {normalizeLegacyActionKinds,openWorkerActions}=await import('../actions.mjs');
 const actions=[{id:'legacy',projectId:'game',text:'Build garage',receipts:[],events:[]},{id:'null',kind:null,projectId:'game'},{id:'pending',kind:'pending',projectId:'game'},{id:'meta',kind:'meta',projectId:'game'},{id:'command',kind:'command',projectId:'game'},{id:'done',kind:'action',revision:'old',projectId:'game'},{id:'other',projectId:'other'}];
 assert.deepEqual(openWorkerActions(actions,'game').map(a=>a.id),['legacy','null','pending']);
 assert.equal(normalizeLegacyActionKinds(actions),true);assert.equal(normalizeLegacyActionKinds(actions),false);
 assert.deepEqual(openWorkerActions(actions,'game').map(a=>a.id),['legacy','null','pending']);
 codeAction(actions[0],'new',{id:'codex'});assert.equal(actions[0].revision,'new');
 });

test('Meta completion requires evidence and resets on reclassification',async()=>{
 const {completeMetaAction}=await import('../actions.mjs');
 const a={kind:'meta',events:[],receipts:[]},actor={id:'codex'};
 assert.equal(publicAction(a,actor).status,'meta-received');
 assert.throws(()=>completeMetaAction(a,'v1',[],actor));
 completeMetaAction(a,'v1',['docs/architecture.md'],actor);
 assert.equal(publicAction(a,actor).status,'meta-completed');assert.equal(a.events.at(-1).type,'metaCompleted');
 setActionKind(a,'action',actor);setActionKind(a,'meta',actor);assert.equal(publicAction(a,actor).status,'meta-received');
});

test('Work colors follow relevant jobs, not downloads or unrelated failures',()=>{
 const actor={id:'administrator'},a={id:'a',projectId:'p',messageId:'m',kind:'action',revision:null,receipts:[],events:[]};
 const job={projectId:'p',messageId:'batch',actionIds:['a'],status:'queued'};
 assert.equal(publicAction(a,actor,[job]).workStatus,'idle');
 job.status='running';assert.equal(publicAction(a,actor,[job]).workStatus,'working');
 job.status='failed';job.error='Build failed';assert.equal(publicAction(a,actor,[job]).workStatus,'failed');
 assert.equal(publicAction(a,actor,[{...job,projectId:'other'}]).workStatus,'idle');
 job.status='completed';assert.equal(publicAction(a,actor,[job]).workStatus,'idle');
 codeAction(a,'v1',actor);assert.equal(publicAction(a,actor,[job]).workStatus,'done');
 receiveAction(a,'v1',actor);assert.equal(publicAction(a,actor,[job]).workStatus,'done');
 const meta={...a,kind:'meta',revision:null,completion:{revision:'v2'}};assert.equal(publicAction(meta,actor).workStatus,'done');
});
