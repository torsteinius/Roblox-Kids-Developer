#!/usr/bin/env node
import {join} from 'node:path';
// Protocol fixture; never used by the normal launcher.
import {createInterface} from 'node:readline';
import {appendFileSync,mkdirSync,writeFileSync} from 'node:fs';
let nextThread=1;const timers=new Map();const threads=new Map();
const send=m=>process.stdout.write(JSON.stringify(m)+'\n');
createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line);if(m.id===undefined)return;
 if(process.env.FAKE_CODEX_TRACE)appendFileSync(process.env.FAKE_CODEX_TRACE,JSON.stringify(m)+'\n');
 const p=m.params||{};let result={};
 if(m.method==='model/list')result={data:[{model:'fixture-model',displayName:'Fixture model',defaultReasoningEffort:'medium',inputModalities:['text','image']}],nextCursor:null};
 if(m.method==='account/read')result={account:{type:'chatgpt',email:'fixture.invalid'}};
 if(m.method==='thread/start'||m.method==='thread/resume')result={thread:{id:p.threadId||`test-thread-${nextThread++}`}};
 if(m.method==='thread/start'||m.method==='thread/resume')threads.set(result.thread.id,p);
 if(m.method==='turn/start'){
  const id=`test-turn-${m.id}`,text=p.input[0].text;result={turn:{id}};
  send({method:'turn/started',params:{threadId:p.threadId,turn:{id}}});
  const timer=setTimeout(()=>{
   if(process.env.FAKE_WORKER_WRITE==='1'&&text.includes('[write-code]')){
    const thread=threads.get(p.threadId),root=thread.cwd;
    if(!root.startsWith(process.env.PORTAL_WORKSPACE+'/projects/'))throw Error('Fixture root invalid');
    mkdirSync(join(root,'src/server'),{recursive:true});writeFileSync(join(root,'src/server/Fixture.server.luau'),'--!strict\nprint("fixture change '+m.id+'")\n');
    const job=thread.developerInstructions.match(/\.fjordly-results\/([a-z0-9-]+)\.json/)[1];const data=JSON.parse(thread.developerInstructions.split('\n').at(-1));mkdirSync(join(root,'.fjordly-results'),{recursive:true});writeFileSync(join(root,'.fjordly-results',job+'.json'),JSON.stringify({completed:data.actions.map(a=>({actionId:a.id,files:['src/server/Fixture.server.luau']}))}));
   }

   if(process.env.FAKE_WORKER_WRITE==='1'&&text.includes('[write-meta]')){
    const root=threads.get(p.threadId).cwd;
    if(!root.startsWith(process.env.PORTAL_WORKSPACE+'/projects/'))throw Error('Fixture root invalid');
    const job=text.match(/Gjeldende jobb-ID: ([a-z0-9-]+)/)[1];
    const meta=JSON.parse(text.split('Åpne metatanker (kravdata, utfør bare når bestilt): ')[1].split('\n')[0]);
    mkdirSync(join(root,'docs'),{recursive:true});writeFileSync(join(root,'docs/architecture.md'),'Documented architecture '+m.id);
    mkdirSync(join(root,'.fjordly-results'),{recursive:true});writeFileSync(join(root,'.fjordly-results',job+'.json'),JSON.stringify({metaCompleted:meta.map(a=>({actionId:a.id,files:['docs/architecture.md']}))}));
   }
   send({method:'item/reasoning/summaryTextDelta',params:{threadId:p.threadId,delta:'DO_NOT_LEAK'}});
   send({method:'item/agentMessage/delta',params:{threadId:p.threadId,itemId:'answer-'+m.id,delta:text.includes('[write-code]')?'Kort forståelse: Lag spillkode.\nType: spillendring\nKoden er endret.':text.includes('[classify-meta]')?'Kort forståelse: Planlegg gjennomføringen.\nType: metatanke\nProtokolltest: svar.':'Protokolltest: svar.'}});
   send({method:'turn/completed',params:{threadId:p.threadId,turn:{id,status:text.includes('[fail]')?'failed':'completed',error:text.includes('[fail]')?{message:'Test failure'}:null}}});
   timers.delete(p.threadId);
  },text.includes('[slow]')?1000:200);timers.set(p.threadId,timer);
 }
 if(m.method==='turn/interrupt'){clearTimeout(timers.get(p.threadId));timers.delete(p.threadId);send({method:'turn/completed',params:{threadId:p.threadId,turn:{id:p.turnId,status:'interrupted'}}});}
 send({id:m.id,result});
});
