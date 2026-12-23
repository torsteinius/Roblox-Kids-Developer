import {GameWorker,workerInstructions} from './worker.mjs';
import {loadClassifier,contextFor,localAssessment,codexAssessment,assess,ClassificationQueue} from './classifier.mjs';
import {selectModel} from './models.mjs';
import http from 'node:http';
import {completeMetaAction,normalizeLegacyActionKinds,openWorkerActions,addAction,codeAction,receiveAction,publicAction,summarizeAction,assistantSummary,setActionKind,classifyAction} from './actions.mjs';
import {ProjectVersions} from './versions.mjs';
import {ConversationHistory} from './history.mjs';
import {PreviewBridge,PreviewStore,loadPreviewBindings} from './preview.mjs';
import {StudioRemote,loadStudioConfig} from './studio-remote.mjs';
import { readFileSync, existsSync, mkdirSync, writeFileSync, renameSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { userInfo, networkInterfaces } from 'node:os';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { CodexBridge, publicEvent } from './codex.mjs';
import { PortalAuth, canAccess } from './auth.mjs';
import { ImageStore, MAX_IMAGE_BYTES } from './images.mjs';
import { migrateProjects, makeProject, projectDirectory, projectInstructions, projectOwners } from './projects.mjs';

const HERE=dirname(fileURLToPath(import.meta.url));
const PORT=Number(process.env.PORTAL_PORT||34873);
const HOST=process.env.PORTAL_HOST||'127.0.0.1';
const LAN=HOST!=='127.0.0.1';
const iface=Object.values(networkInterfaces()).flat().find(i=>i.address===HOST&&i.family==='IPv4');
if(LAN&&(!iface||! /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(HOST)))throw Error('PORTAL_HOST må være en privat IPv4-adresse på denne Mac-en.');
const ORIGIN=`http://${HOST}:${PORT}`;
const tailscaleHost=process.env.PORTAL_TAILSCALE_HOST;
if(tailscaleHost&&(!LAN||!/^([a-z0-9-]+\.)+ts\.net$/.test(tailscaleHost)))throw Error('Ugyldig Tailscale-vertsnavn for Fjordly.');
const tailscaleOrigin=tailscaleHost?`https://${tailscaleHost}`:null;

function ipv4(value){return value.split('.').reduce((n,v)=>(n<<8)|Number(v),0)>>>0;}
function localPeer(req){
  const peer=req.socket.remoteAddress?.replace(/^::ffff:/,'');
  return LAN ? /^\d+\.\d+\.\d+\.\d+$/.test(peer||'')&&(ipv4(peer)&ipv4(iface.netmask))===(ipv4(HOST)&ipv4(iface.netmask)) : peer==='127.0.0.1';
}
function equal(a,b){const x=Buffer.from(a||''),y=Buffer.from(b||'');return x.length===y.length&&timingSafeEqual(x,y);}
const OWNER=process.env.PORTAL_OWNER || userInfo().username;
const DATA=resolve(process.env.PORTAL_DATA||join(HERE,'.local'));
const BINARY=process.env.PORTAL_CODEX||'/Applications/ChatGPT.app/Contents/Resources/codex';
mkdirSync(DATA,{recursive:true,mode:0o700});
const keyFile=join(DATA,'lan-access-key');
if(!existsSync(keyFile))writeFileSync(keyFile,randomBytes(24).toString('hex'),{mode:0o600});
const accessKey=process.env.PORTAL_ACCESS_KEY||readFileSync(keyFile,'utf8').trim();
const auth=new PortalAuth(DATA,OWNER);
const images=new ImageStore(DATA);
const classifierConfig=loadClassifier(DATA),classificationQueue=new ClassificationQueue();
const conversationHistory=new ConversationHistory(DATA);
const WORKSPACE=resolve(process.env.PORTAL_WORKSPACE||resolve(HERE,'../..'));
const workerEnabled=process.env.PORTAL_WORKER==='1'||(!process.env.PORTAL_CODEX&&!process.env.PORTAL_DATA);
const worker=new GameWorker({data:DATA,workspace:WORKSPACE,rojo:process.env.PORTAL_ROJO||join(WORKSPACE,'.tools/bin/rojo')});
const versions=new ProjectVersions({data:DATA,workspace:WORKSPACE,bindings:worker.bindings,commitSources:workerEnabled});
const previewBridge=new PreviewBridge(join(HERE,'../tools/portal_preview.py'));
const previews=new PreviewStore({data:DATA,bindings:loadPreviewBindings(DATA),capture:place=>previewBridge.capture(place)});
const remoteStudio=new StudioRemote(loadStudioConfig(DATA));
const file=join(DATA,'conversations.json');
const saved=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{owner:OWNER,osUser:userInfo().username,conversations:[]};
if(saved.owner!==OWNER || saved.osUser!==userInfo().username) throw Error('Dette dataområdet tilhører en annen bruker. Bruk eget område og egen innlogging.');
migrateProjects(saved,file);
if(!saved.actions){if(existsSync(file)&&!existsSync(file+'.before-actions.bak'))copyFileSync(file,file+'.before-actions.bak');saved.actions=[];}
if(!saved.jobs){if(existsSync(file)&&!existsSync(file+'.before-workers.bak'))copyFileSync(file,file+'.before-workers.bak');saved.jobs=[];}
for(const job of saved.jobs)if(job.status==='running'){job.status='interrupted';job.error='Portalen ble startet på nytt. Delvise endringer er bevart; send en ny beskjed for å fortsette.';}
if(saved.actions.some(a=>a.kind==null)){
 if(existsSync(file)&&!existsSync(file+'.before-action-kinds.bak'))copyFileSync(file,file+'.before-action-kinds.bak');
 normalizeLegacyActionKinds(saved.actions);
}
const downloadReceipts=new Map();
for(const p of saved.projects)projectDirectory(DATA,p);
for (const c of saved.conversations) if(c.status==='working') c.status='interrupted';
let modelCatalog=[];
let ready=false, connection='Kobler til din Codex …';
const active=new Map();
const maxParallel=3;
let codexClassifying=0;
const csrf=randomBytes(32).toString('hex');
const streams=new Map();
const bridge=new CodexBridge({binary:BINARY,cwd:join(HERE,'context')});
const writerBridge=workerEnabled?new CodexBridge({binary:BINARY,cwd:WORKSPACE,writable:true}):null;
function classifyIdea(action,conversation,message,actor){
  if(!classifierConfig||action.classification)return;
  action.classification={status:'queued',confidence:null};
  const input=contextFor(conversation.messages,message),eventCount=action.events.length;
  void classificationQueue.run(async()=>{
    const fallbackModel=modelCatalog.some(m=>m.model===classifierConfig.fallbackModel)?classifierConfig.fallbackModel:null;
    const result=await assess({input,actor,localModel:classifierConfig.model,fallbackModel,
      local:input=>localAssessment(classifierConfig,input),
      fallback:async input=>{if(!ready||active.size+codexClassifying>=maxParallel)throw Error('Codex busy');codexClassifying++;try{return await codexAssessment(bridge,fallbackModel,input);}finally{codexClassifying--;}}});
    if(action.events.slice(eventCount).some(e=>e.type==='kindChanged'||e.type==='coded'))return;
    action.classification=result;
    if(result.kind!=='pending'){setActionKind(action,result.kind,{id:result.source});action.classifiedBy=result.source;}
    if(result.summary)summarizeAction(action,result.summary,result.source);
    action.events.push({type:'classified',assessment:result,actorId:result.source,at:result.at});commit();
  }).catch(()=>{action.classification={status:'unavailable',confidence:null};commit();});
}
function snapshot(actor) {
  const projects=saved.projects.filter(p=>canAccess(actor,p));
  const ids=new Set(projects.map(p=>p.id));
  return {workerEnabled,jobs:saved.jobs.filter(j=>ids.has(j.projectId)).map(({id,projectId,conversationId,messageId,status,stage,artifact,afterVersion,error})=>({id,projectId,conversationId,messageId,status,stage,artifact,afterVersion,error})),models:actor.role==='admin'?modelCatalog:[],owner:actor.name,user:{id:actor.id,name:actor.name,role:actor.role},canUseCodex:actor.role==='admin',ready,connection:actor.role==='admin'?connection:'Idéverksted · lagre ideer til prosjektet',active:Object.fromEntries([...active].filter(([id])=>ids.has(id))),maxParallel,projects,projectOwners,actions:saved.actions.filter(a=>ids.has(a.projectId)).map(a=>publicAction(a,actor,saved.jobs)),conversations:saved.conversations.filter(c=>ids.has(c.projectId))};
}
function save() { conversationHistory.record(saved.conversations);const tmp=file+'.tmp';writeFileSync(tmp,JSON.stringify(saved,null,2),{mode:0o600});renameSync(tmp,file); }
function broadcast() { for(const [res,req] of streams){const actor=auth.authenticate(req,accessKey);if(actor)res.write('data: '+JSON.stringify(snapshot(actor))+'\n\n');else{res.end();streams.delete(res);}} }
function commit() {save();broadcast();}
function reply(res,status,body) {res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body));}
function failTurn(projectId,message) {
  const job=saved.jobs.find(j=>j.projectId===projectId&&j.status==='running');if(job){job.status='failed';job.error=message;}
  const c=saved.conversations.find(c=>c.id===active.get(projectId)); if(c){c.status='failed';c.error=message;} active.delete(projectId);commit();queueMicrotask(pumpJobs);
}

let shuttingDown=false;
function pumpJobs(){
 if(!workerEnabled||!ready||shuttingDown)return;
 for(const job of saved.jobs){
  if(active.size+codexClassifying>=maxParallel)break;
  if(job.status!=='queued'||active.has(job.projectId))continue;
  const c=saved.conversations.find(c=>c.id===job.conversationId);
  const project=saved.projects.find(p=>p.id===job.projectId);
  if(!c||!project){job.status='failed';job.error='Prosjekt eller samtale mangler.';continue;}
  job.status='running';job.stage='Forbereder prosjekt';active.set(job.projectId,c.id);c.currentJobId=job.id;c.status='working';c.error=null;c.turnId=null;commit();
  void startJob(job,c,project).catch(()=>failTurn(project.id,'Kodearbeidet kunne ikke starte. Ingen jobb er merket kodet. Kontroller prosjekt og Codex-tilgang.'));
 }
}
async function startJob(job,c,project){
 const {root,name}=await worker.prepare(project);job.sourceName=name;
 const before=await versions.capture(project,{actor:job.actorName,reason:'Før kodearbeid'});job.beforeVersion=before.version?.id;c.beforeVersion=job.beforeVersion;c.versionActor=job.actorName;
 if(job.cancelRequested){job.status='interrupted';c.status='interrupted';active.delete(project.id);commit();pumpJobs();return;}
 const message=c.messages.find(m=>m.id===job.messageId);
 const ideas=openWorkerActions(saved.actions,project.id);
 job.actionIds=ideas.map(a=>a.id);
 const metaIdeas=saved.actions.filter(a=>a.projectId===project.id&&a.kind==='meta'&&!a.completion).map(a=>({id:a.id,text:a.text,summary:a.summary}));
 const t=await writerBridge.thread(c.workerVersion===1?c.threadId:null,workerInstructions(project,job.actorName,{root,jobId:job.id,actions:ideas,rojo:worker.rojo}),root,job.selection,{root});
 c.threadId=t.thread.id;c.workerVersion=1;if(t.model)c.model=t.model;if(t.reasoningEffort)c.modelReasoningEffort=t.reasoningEffort;
 const context=c.messages.slice(0,c.messages.indexOf(message)).slice(-16).map(m=>({role:m.role,text:(m.text||'').slice(0,3000)}));
 job.stage='Codex arbeider';commit();
 if(job.cancelRequested){job.status='interrupted';c.status='interrupted';active.delete(project.id);commit();pumpJobs();return;}
 const attached=images.resolve(message.images?.map(i=>i.id),project.id);
 const result=await writerBridge.send(c.threadId,`Avsender: ${job.actorName}\nGjeldende jobb-ID: ${job.id}. Skriv fullføringsrapport for DENNE jobben i .fjordly-results/${job.id}.json; tidligere rapportstier gjelder ikke.\nOppdatert idéliste med handlings-ID-er (kravdata): ${JSON.stringify(ideas)}\nÅpne metatanker (kravdata, utfør bare når bestilt): ${JSON.stringify(metaIdeas)}\nTidligere samtale (bakgrunn): ${JSON.stringify(context)}\n\nNy melding: ${message.text||'Se vedlagte bilder.'}`,attached.map(i=>images.path(i)),job.selection);
 c.turnId=result.turn.id;if(job.selection.model)c.model=job.selection.model;
 if(job.cancelRequested)await writerBridge.stop(c.threadId,c.turnId);save();
}
async function finishJob(job,c,project,status){
 job.stage='Lagrer kildeversjon';commit();
 const snapshot=await versions.capture(project,{actor:job.actorName,reason:status==='completed'?'Etter kodearbeid':'Delvis kodearbeid'});
 job.afterVersion=snapshot.version?.id;job.sourceRevision=snapshot.sourceRevision;c.afterVersion=job.afterVersion;
 if(status!=='completed'||job.cancelRequested){job.status=job.cancelRequested?'interrupted':status;job.stage='Stoppet; delvise endringer bevart';return;}
 const changed=job.beforeVersion&&job.afterVersion&&job.beforeVersion!==job.afterVersion? (await versions.git(versions.repo(project.id),['diff','--name-only',job.beforeVersion,job.afterVersion,'--','content/projects/'+job.sourceName])).trim().split('\n').filter(Boolean):[];
 const codeFiles=changed.filter(p=>p.endsWith('.luau')||p.endsWith('.lua')||p.endsWith('.project.json'));
 if(codeFiles.length){
  job.stage='Bygger med Rojo';commit();
  try{job.artifact=await worker.build(project,job.id,{name:job.sourceName,archive:await versions.archive(project,job.afterVersion)});job.artifact.revision=job.afterVersion;}
  catch{job.status='failed';job.error='Koden er lagret, men Rojo-bygget feilet. Ingen ideer er merket kodet. Be Codex rette bygget.';c.error=job.error;return;}
  if(job.cancelRequested){job.status='interrupted';job.stage='Stoppet';return;}
  const report=await worker.report(join(WORKSPACE,'projects',job.sourceName),job.id);
  for(const item of report?.completed||[]){
   const action=saved.actions.find(a=>a.id===item.actionId&&a.projectId===project.id&&a.kind==='action');
   if(!action||!Array.isArray(item.files)||!item.files.length||!item.files.every(f=>typeof f==='string'&&codeFiles.includes('content/projects/'+job.sourceName+'/'+f)))continue;
   codeAction(action,job.afterVersion,{id:'codex'});action.implementation={jobId:job.id,files:item.files,build:'passed',runtimeTested:false};
  }
  const notice={id:randomUUID(),role:'assistant',author:'Fjordly',text:'Kildeendringene er lagret i Git, og Rojo-bygget er klart for nedlasting. Bygget er ikke en spilltest i Roblox Studio.',at:new Date().toISOString(),jobId:job.id};c.messages.push(notice);
 }
 const metaReport=await worker.report(join(WORKSPACE,'projects',job.sourceName),job.id);
 for(const item of metaReport?.metaCompleted||[]){
  const action=saved.actions.find(a=>a.id===item.actionId&&a.projectId===project.id&&a.kind==='meta');
  if(!action||!Array.isArray(item.files)||!item.files.length||!item.files.every(f=>typeof f==='string'&&changed.includes('content/projects/'+job.sourceName+'/'+f)))continue;
  completeMetaAction(action,job.afterVersion,item.files,{id:'codex'});
 }
 job.status='completed';job.stage=codeFiles.length?'Bygg klart':'Svar ferdig';
}

save();
let flushTimer;
async function handleNotification(msg,isWriter=false){
  const e=publicEvent(msg); if(!e)return;
  const c=saved.conversations.find(c=>c.threadId===e.threadId&&Boolean(c.workerVersion===1)===isWriter);if(!c || c.id!==active.get(c.projectId))return;
  if(e.type==='started')c.turnId=e.turnId;
  if(e.type==='delta'||e.type==='message') {
    let item=c.messages.find(m=>m.id===e.itemId);
    if(!item){item={id:e.itemId,role:'assistant',author:'Codex',text:'',at:new Date().toISOString(),...(c.currentJobId?{jobId:c.currentJobId}:{})};c.messages.push(item);}
    item.text=e.type==='delta'?item.text+e.text:e.text;
    clearTimeout(flushTimer);flushTimer=setTimeout(commit,120);
    broadcast();
  }
  if(e.type==='done'){
    c.status=e.status;c.error=e.error||null;
    if(e.status==='completed'){
      const running=saved.jobs.find(j=>j.id===c.currentJobId&&j.status==='running');
      const message=running?c.messages.find(m=>m.id===running.messageId):c.messages.findLast(m=>m.role==='user');
      const action=saved.actions.find(a=>a.messageId===message?.id);
      const answer=c.messages.slice(c.messages.indexOf(message)+1).findLast(m=>m.role==='assistant'&&(!running||m.jobId===running.id));
      const summary=assistantSummary(answer?.text);
      if(action&&!classifierConfig){if(summary)summarizeAction(action,summary,'codex');classifyAction(action,answer?.text);}
    }
    const job=saved.jobs.find(j=>j.id===c.currentJobId&&j.status==='running');
    if(job){
      try{await finishJob(job,c,saved.projects.find(p=>p.id===c.projectId),e.status);}catch{job.status='failed';job.error='Versjon eller bygg kunne ikke lagres. Delvise filer er bevart.';c.error=job.error;}
      c.status=job.status;active.delete(c.projectId);commit();pumpJobs();return;
    }
    try{const project=saved.projects.find(p=>p.id===c.projectId);const result=await versions.capture(project,{actor:c.versionActor||OWNER,reason:'Etter AI-samtale'});c.afterVersion=result.version?.id;c.versionError=null;}
    catch{c.versionError='Kontrollpunkt etter samtalen kunne ikke lagres. Bruk Lagre versjon.';}
    active.delete(c.projectId);commit();
  }
}
bridge.on('notification',msg=>{void handleNotification(msg).catch(()=>{});});
writerBridge?.on('notification',msg=>{void handleNotification(msg,true).catch(()=>{});});
writerBridge?.on('disconnect',()=>{ready=false;connection='Kodearbeideren er frakoblet. Start portalen på nytt.';for(const id of active.keys())failTurn(id,connection);broadcast();});
bridge.on('disconnect',()=>{ready=false;connection='Codex er frakoblet. Start portalen på nytt.';for(const id of active.keys())failTurn(id,connection);broadcast();});
function sameSite(req,origin,proxied) {
  const navigation=req.method==='GET'&&req.headers['sec-fetch-mode']==='navigate'&&req.headers['sec-fetch-dest']==='document';
  const trustedPeer=proxied?req.socket.remoteAddress==='127.0.0.1':localPeer(req);
  return trustedPeer&&req.headers.host===new URL(origin).host&&(!req.headers.origin||req.headers.origin===origin)&&(req.headers['sec-fetch-site']!=='cross-site'||navigation);
}
async function body(req,limit=20000) {
  if(Number(req.headers['content-length'])>limit){req.resume();throw Error('Meldingen er for stor.');}
  const chunks=[];let size=0;for await(const chunk of req.iterator({destroyOnReturn:false})){size+=chunk.length;if(size>limit){req.resume();throw Error('Meldingen er for stor.');}chunks.push(chunk);}
  return JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}');
}
async function handleRequest(req,res,origin,proxied=false){
  const cookie=value=>proxied?value+'; Secure':value;
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  if(!sameSite(req,origin,proxied))return reply(res,403,{error:'Kun lokal tilgang fra dette nettstedet er tillatt.'});
  const url=new URL(req.url,origin);
  try {
    const icons={'/favicon.svg':'image/svg+xml','/favicon.ico':'image/x-icon','/favicon-32.png':'image/png','/apple-touch-icon.png':'image/png'};
    if(req.method==='GET'&&Object.hasOwn(icons,url.pathname)){
      res.writeHead(200,{'Content-Type':icons[url.pathname],'Cache-Control':'public, max-age=86400'});
      return res.end(readFileSync(join(HERE,'dist',url.pathname.slice(1))));
    }
    if(req.method==='GET'&&url.pathname==='/connect'&&accessKey){
      if(!equal(url.searchParams.get('key'),accessKey))return reply(res,403,{error:'Ugyldig tilgangslenke.'});
      res.writeHead(303,{'Set-Cookie':cookie(`fjordly_access=${accessKey}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`),'Location':'/'});return res.end();
    }
    if(req.method==='GET'&&['/login','/setup','/auth.js','/style.css'].includes(url.pathname)){
      const name=url.pathname==='/auth.js'?'auth.js':url.pathname==='/style.css'?'style.css':'auth.html';
      res.writeHead(200,{'Content-Type':name.endsWith('.js')?'text/javascript; charset=utf-8':name.endsWith('.css')?'text/css; charset=utf-8':'text/html; charset=utf-8'});return res.end(readFileSync(join(HERE,'dist',name)));
    }
    if(req.method==='POST'&&['/api/login','/api/setup'].includes(url.pathname)){
      try{const input=await body(req);const actor=url.pathname==='/api/login'?auth.login(input,req.socket.remoteAddress):auth.setup(input,req.socket.remoteAddress);
        res.setHeader('Set-Cookie',[auth.issue(actor),'fjordly_access=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'].map(cookie));return reply(res,200,{ok:true});
      }catch(error){return reply(res,400,{error:error.message});}
    }
    const actor=auth.authenticate(req,accessKey);
    if(!actor){
      if(req.method==='GET'&&['/','/studio'].includes(url.pathname)){
        res.writeHead(303,{'Location':'/login'});
        return res.end();
      }
      return reply(res,401,{error:'Logg inn i portalen først.'});
    }
    if(url.pathname==='/studio'||url.pathname==='/studio.js'||url.pathname==='/studio.css'||url.pathname.includes('/studio/')){
      if(actor.role!=='admin')return reply(res,403,{error:'Studio-styring testes foreløpig bare av Administrator.'});
      if(req.method==='GET'&&['/studio','/studio.js','/studio.css'].includes(url.pathname)){
        const name=url.pathname==='/studio'?'studio.html':url.pathname.slice(1);
        res.writeHead(200,{'Content-Type':name.endsWith('.js')?'text/javascript; charset=utf-8':name.endsWith('.css')?'text/css; charset=utf-8':'text/html; charset=utf-8'});return res.end(readFileSync(join(HERE,'dist',name)));
      }
      const route=url.pathname.match(/^\/api\/projects\/([a-z0-9-]+)\/studio\/(status|open|frame|input|close)$/);
      if(!route)return reply(res,404,{error:'Fant ikke Studio-funksjonen.'});
      const project=saved.projects.find(p=>p.id===route[1]);
      if(!project||!canAccess(actor,project))return reply(res,404,{error:'Prosjektet finnes ikke.'});
      const action=route[2];
      if(req.method==='GET'&&action==='status')return reply(res,200,await remoteStudio.status(project.id));
      if(req.method==='GET'&&action==='frame'){
        try{const frame=await remoteStudio.frame(project.id,actor.id,req.headers['x-studio-lease']);
          res.writeHead(200,{'Content-Type':'image/jpeg','X-Studio-Control':String(frame.controllable),'X-Studio-Frame-Time':frame.at||'','Content-Length':frame.bytes.length});return res.end(frame.bytes);
        }catch(error){return reply(res,409,{error:error.message});}
      }
      if(req.method==='POST'&&['open','input','close'].includes(action)){
        if(req.headers['x-portal-token']!==csrf)return reply(res,403,{error:'Last siden på nytt før du kobler til.'});
        const data=await body(req);
        try{
          if(action==='open')return reply(res,200,await remoteStudio.open(project.id,actor.id));
          if(action==='input')return reply(res,200,await remoteStudio.input(project.id,actor.id,data.lease,data.events));
          await remoteStudio.close(project.id,actor.id,data.lease);return reply(res,200,{ok:true});
        }catch(error){return reply(res,409,{error:error.message});}
      }
      return reply(res,405,{error:'Metoden er ikke tillatt.'});
    }
    const buildRoute=url.pathname.match(/^\/api\/projects\/([a-z0-9-]+)\/builds\/([a-z0-9-]+)\/(download|received)$/);
    if(buildRoute){
      const project=saved.projects.find(p=>p.id===buildRoute[1]);
      const job=saved.jobs.find(j=>j.projectId===project?.id&&j.id===buildRoute[2]&&j.artifact);
      if(!project||!canAccess(actor,project)||!job)return reply(res,404,{error:'Bygget finnes ikke.'});
      if(req.method!=='POST'&&!(req.method==='GET'&&buildRoute[3]==='download'))return reply(res,405,{error:'Bruk nedlastingsknappen.'});
      if(req.method==='POST'&&req.headers['x-portal-token']!==csrf)return reply(res,403,{error:'Last siden på nytt før du sender.'});
      if(buildRoute[3]==='received'){
        const input=await body(req),receipt=downloadReceipts.get(input.receipt);
        if(!receipt||receipt.kind!=='build'||receipt.actorId!==actor.id||receipt.projectId!==project.id||receipt.jobId!==job.id||receipt.revision!==job.afterVersion||receipt.expires<Date.now())return reply(res,409,{error:'Hent bygget før du registrerer mottak.'});
        let received=0;
        for(const id of receipt.actionIds){
          const action=saved.actions.find(a=>a.id===id&&a.projectId===project.id&&a.kind==='action'&&a.revision===receipt.revision);
          if(action){receiveAction(action,receipt.revision,actor);received++;}
        }
        downloadReceipts.delete(input.receipt);commit();return reply(res,200,{ok:true,received});
      }
      const bytes=readFileSync(worker.artifact(project.id,job.id)),headers={'Content-Type':'application/octet-stream','Content-Disposition':`attachment; filename="fjordly-${project.id}-${job.afterVersion.slice(0,8)}.rbxlx"`,'Content-Length':bytes.length};
      if(req.method==='POST'){
        for(const [key,value] of downloadReceipts)if(value.expires<Date.now())downloadReceipts.delete(key);
        const token=randomBytes(24).toString('hex');
        downloadReceipts.set(token,{kind:'build',actorId:actor.id,projectId:project.id,jobId:job.id,revision:job.afterVersion,actionIds:saved.actions.filter(a=>a.projectId===project.id&&a.kind==='action'&&a.revision===job.afterVersion).map(a=>a.id),expires:Date.now()+600000});
        headers['X-Download-Receipt']=token;headers['X-Code-Version']=job.afterVersion;
      }
      res.writeHead(200,headers);return res.end(bytes);
    }
    const previewRoute=url.pathname.match(/^\/api\/projects\/([a-z0-9-]+)\/preview(\/image)?$/);
    if(req.method==='GET'&&previewRoute){
      const project=saved.projects.find(p=>p.id===previewRoute[1]);
      if(!project||!canAccess(actor,project))return reply(res,404,{error:'Prosjektet finnes ikke.'});
      if(!previewRoute[2])return reply(res,200,previews.status(project.id));
      const bytes=previews.image(project.id);if(!bytes)return reply(res,404,{error:'Ingen forhåndsvisning ennå.'});
      res.writeHead(200,{'Content-Type':previews.mime(project.id),'Content-Length':bytes.length});return res.end(bytes);
    }
    const actionRoute=url.pathname.match(/^\/api\/projects\/([a-z0-9-]+)\/actions\/([a-z0-9-]+)\/(code|download|received|summary|kind)$/);
    if(actionRoute){
      const project=saved.projects.find(p=>p.id===actionRoute[1]);
      const action=saved.actions.find(a=>a.id===actionRoute[2]&&a.projectId===project?.id);
      if(!project||!canAccess(actor,project)||!action)return reply(res,404,{error:'Handlingen finnes ikke.'});
      if(req.method!=='POST')return reply(res,405,{error:'Bruk handlingsknappen.'});
      if(req.headers['x-portal-token']!==csrf)return reply(res,403,{error:'Last siden på nytt før du sender.'});
      const input=await body(req);
      if(actionRoute[3]==='kind'){
        if(actor.role!=='admin'&&action.authorId!==actor.id)return reply(res,403,{error:'Du kan bare endre typen på egne ideer.'});
        setActionKind(action,input.kind,actor);commit();return reply(res,200,{ok:true});
      }
      if(action.kind&&action.kind!=='action'&&['code','download','received'].includes(actionRoute[3]))return reply(res,409,{error:'Bare vurderte spillendringer har kode- og hentestatus.'});
      if(actionRoute[3]==='summary'){
        if(actor.role!=='admin')return reply(res,403,{error:'Bare Administrator kan endre forståelsen av handlingen.'});
        summarizeAction(action,input.summary,actor.id);commit();return reply(res,200,{ok:true});
      }
      if(actionRoute[3]==='code'){
        if(actor.role!=='admin')return reply(res,403,{error:'Bare Administrator kan bekrefte at en handling er kodet.'});
        const listing=await versions.list(project);
        if(input.revision!==null&&(listing.scope!=='game'||!listing.versions.some(v=>v.id===input.revision)))return reply(res,400,{error:'Velg en lagret kodeversjon i dette spillprosjektet.'});
        codeAction(action,input.revision,actor);commit();return reply(res,200,{ok:true});
      }
      if(actionRoute[3]==='download'){
        if(!action.revision)return reply(res,409,{error:'Handlingen er ikke kodet ennå.'});
        const revision=action.revision,bytes=await versions.archive(project,revision);
        for(const [key,value] of downloadReceipts)if(value.expires<Date.now())downloadReceipts.delete(key);
        const token=randomBytes(24).toString('hex');downloadReceipts.set(token,{actorId:actor.id,actionId:action.id,revision,expires:Date.now()+600000});
        res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':`attachment; filename="fjordly-${project.id}-${revision.slice(0,8)}.zip"`,'X-Download-Receipt':token,'X-Code-Version':revision,'Content-Length':bytes.length});return res.end(bytes);
      }
      const receipt=downloadReceipts.get(input.receipt);
      if(!receipt||receipt.actorId!==actor.id||receipt.actionId!==action.id||receipt.expires<Date.now()||receipt.revision!==action.revision)return reply(res,409,{error:'Last ned gjeldende kodeversjon før du registrerer mottak.'});
      receiveAction(action,receipt.revision,actor);commit();downloadReceipts.delete(input.receipt);return reply(res,200,{ok:true});
    }
    const historyRoute=url.pathname.match(/^\/api\/projects\/([a-z0-9-]+)\/history$/);
    if(req.method==='GET'&&historyRoute){
      const project=saved.projects.find(p=>p.id===historyRoute[1]);
      if(!project||!canAccess(actor,project))return reply(res,404,{error:'Prosjektet finnes ikke.'});
      res.setHeader('Content-Disposition',`attachment; filename="fjordly-${project.id}-samtaler.json"`);
      return reply(res,200,{schemaVersion:1,project,exportedAt:new Date().toISOString(),conversations:saved.conversations.filter(c=>c.projectId===project.id),events:conversationHistory.events(project.id),actions:saved.actions.filter(a=>a.projectId===project.id).map(a=>publicAction(a,actor,saved.jobs))});
    }
    const versionRoute=url.pathname.match(/^\/api\/projects\/([a-z0-9-]+)\/versions(?:\/([a-f0-9]{40})\/download)?$/);
    if(versionRoute){
      const project=saved.projects.find(p=>p.id===versionRoute[1]);
      if(!project||!canAccess(actor,project))return reply(res,404,{error:'Prosjektet finnes ikke.'});
      try{
        if(req.method==='GET'&&versionRoute[2]){
          const bytes=await versions.archive(project,versionRoute[2]);
          res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':`attachment; filename="fjordly-${project.id}-${versionRoute[2].slice(0,8)}.zip"`,'Content-Length':bytes.length});return res.end(bytes);
        }
        if(req.method==='GET')return reply(res,200,await versions.list(project));
        if(req.method==='POST'&&!versionRoute[2]){
          if(req.headers['x-portal-token']!==csrf)return reply(res,403,{error:'Last siden på nytt før du sender.'});
          if(actor.role!=='admin')return reply(res,403,{error:'Bare Administrator kan lagre spillversjoner i denne piloten.'});
          if(active.has(project.id))return reply(res,409,{error:'Vent til prosjektets kodejobb er ferdig.'});
          return reply(res,200,await versions.capture(project,{actor:actor.name,reason:'Manuelt kontrollpunkt'}));
        }
        return reply(res,405,{error:'Metoden er ikke tillatt.'});
      }catch{return reply(res,409,{error:'Versjonen kunne ikke behandles. Filene kan være i endring. Prøv igjen.'});}
    }
    if(req.method==='GET'&&url.pathname.startsWith('/api/images/')){
      const image=images.get(url.pathname.slice('/api/images/'.length));
      const project=image&&saved.projects.find(p=>p.id===image.projectId);
      if(!project||!canAccess(actor,project))return reply(res,404,{error:'Bildet finnes ikke.'});
      res.writeHead(200,{'Content-Type':image.mime,'Content-Length':image.size});return res.end(readFileSync(images.path(image)));
    }
    if(req.method==='GET'&&url.pathname==='/api/accounts'){
      if(actor.role!=='admin')return reply(res,403,{error:'Bare administrator kan åpne kontooversikten.'});
      return reply(res,200,{users:auth.list()});
    }
    if(req.method==='GET' && url.pathname==='/api/state')return reply(res,200,{...snapshot(actor),csrf});
    if(req.method==='GET' && url.pathname==='/api/events'){
      res.writeHead(200,{'Content-Type':'text/event-stream','Connection':'keep-alive'});streams.set(res,req);res.write('data: '+JSON.stringify(snapshot(actor))+'\n\n');
      const timer=setInterval(()=>res.write(': keepalive\n\n'),15000);
      req.on('close',()=>{streams.delete(res);clearInterval(timer);});return;
    }
    if(req.method==='POST'){
      if(req.headers['x-portal-token']!==csrf)return reply(res,403,{error:'Last siden på nytt før du sender.'});
      const data=await body(req,url.pathname==='/api/images'?Math.ceil(MAX_IMAGE_BYTES/3)*4+4096:20000);
      if(url.pathname==='/api/actions'){
        const project=saved.projects.find(p=>p.id===data.projectId);
        if(!project||!canAccess(actor,project))return reply(res,404,{error:'Prosjektet finnes ikke.'});
        const conversation=saved.conversations.find(c=>c.projectId===project.id&&c.messages.some(m=>m.id===data.messageId&&m.role==='user'));
        if(!conversation)return reply(res,404,{error:'Meldingen finnes ikke i prosjektet.'});
        const message=conversation.messages.find(m=>m.id===data.messageId);
        const action=addAction(saved,conversation,message);classifyIdea(action,conversation,message,actor);commit();return reply(res,200,{action:publicAction(action,actor)});
      }
      if(url.pathname==='/api/images'){
        const project=saved.projects.find(p=>p.id===data.projectId);
        if(!project||!canAccess(actor,project))return reply(res,404,{error:'Prosjektet finnes ikke.'});
        try{return reply(res,201,{image:images.add(project.id,actor.id,data)});}catch(error){return reply(res,400,{error:error.message});}
      }
      if(url.pathname==='/api/logout'){
        auth.logout(req);res.setHeader('Set-Cookie',['fjordly_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0','fjordly_access=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'].map(cookie));broadcast();return reply(res,200,{ok:true});
      }
      if(url.pathname==='/api/projects'){
        try{
          if(actor.role!=='admin'&&data.owner!=='shared'&&data.owner!==actor.id)return reply(res,403,{error:'Du kan opprette egne prosjekter eller fellesprosjekter.'});
          const project=makeProject(data,saved.projects);
          projectDirectory(DATA,project);if(workerEnabled)await worker.prepare(project);await versions.capture(project,{actor:actor.name,reason:'Prosjekt opprettet'});saved.projects.push(project);commit();
          return reply(res,201,{project});
        }catch(error){return reply(res,400,{error:error.message});}
      }
      if(url.pathname==='/api/messages'){
        if(actor.role==='admin'&&!ready)return reply(res,503,{error:connection});
        const project=saved.projects.find(p=>p.id===(data.projectId??'shared-world'));
        if(!project||!canAccess(actor,project))return reply(res,404,{error:'Prosjektet finnes ikke.'});
        if(!workerEnabled&&active.has(project.id))return reply(res,409,{error:'Codex arbeider allerede i dette prosjektet. Vent, eller trykk Stopp.'});
        if(!workerEnabled&&actor.role==='admin'&&active.size+codexClassifying>=maxParallel)return reply(res,409,{error:'Tre prosjekter arbeider allerede. Vent til ett er ferdig.'});
        if(workerEnabled&&actor.role==='admin'&&saved.jobs.filter(j=>['queued','running'].includes(j.status)).length>=50)return reply(res,429,{error:'Arbeidskøen er full. Vent litt før du sender.'});
        const text=typeof data.text==='string'?data.text.trim():'';
        let attached;try{attached=images.resolve(data.imageIds,project.id);}catch(error){return reply(res,400,{error:error.message});}
        if((!text&&!attached.length)||text.length>8000)return reply(res,400,{error:'Skriv en melding på inntil 8000 tegn, eller legg ved et bilde.'});
        let selection;try{selection=selectModel(data.model,actor,modelCatalog,attached.length>0);}catch(error){return reply(res,400,{error:error.message});}
        let c=data.conversationId?saved.conversations.find(c=>c.id===data.conversationId):null;
        if(data.conversationId&&(!c||c.projectId!==project.id))return reply(res,404,{error:'Samtalen finnes ikke i dette prosjektet.'});
        if(!c){c={id:randomUUID(),projectId:project.id,title:(text||'Bilde: '+attached[0].name).slice(0,48),messages:[],status:'idle'};saved.conversations.unshift(c);}
        if(!workerEnabled||!active.has(project.id)){c.status=actor.role==='admin'?(workerEnabled?'queued':'working'):'draft';c.error=null;c.turnId=null;}if(actor.role==='admin'&&!workerEnabled)active.set(project.id,c.id);
        const message={...(selection.model?{requestedModel:selection.model,requestedEffort:selection.effort}:{}),id:randomUUID(),role:'user',author:actor.name,authorId:actor.id,text,images:attached.map(image=>images.public(image)),at:new Date().toISOString()};c.messages.push(message);if(data.saveAsAction!==false){const action=addAction(saved,c,message);classifyIdea(action,c,message,actor);}commit();
        if(workerEnabled&&actor.role==='admin'){const job={id:randomUUID(),projectId:project.id,conversationId:c.id,messageId:message.id,actorId:actor.id,actorName:actor.name,selection,status:'queued',at:new Date().toISOString()};saved.jobs.push(job);commit();reply(res,202,{conversationId:c.id,jobId:job.id});pumpJobs();return;}
        reply(res,202,{conversationId:c.id});
        if(actor.role!=='admin')return;
        try {
          const checkpoint=await versions.capture(project,{actor:actor.name,reason:'Før AI-samtale'});c.beforeVersion=checkpoint.version?.id;c.versionActor=actor.name;c.versionError=null;save();
          const t=await bridge.thread(c.threadId,projectInstructions(project,actor.name),projectDirectory(DATA,project),selection);c.threadId=t.thread.id;if(typeof t.model==='string')c.model=t.model;if(typeof t.reasoningEffort==='string')c.modelReasoningEffort=t.reasoningEffort;save();
          const result=await bridge.send(c.threadId,`Avsender: ${actor.name}\n\n${text||'Se på de vedlagte bildene.'}`,attached.map(image=>images.path(image)),selection);if(selection.model){c.model=selection.model;c.modelReasoningEffort=selection.effort;}c.turnId=result.turn.id;save();
        }catch{failTurn(project.id,'Codex kunne ikke fullføre. Kontroller innlogging/tilgang i Codex og prøv igjen.');}
        return;
      }
      if(url.pathname==='/api/stop'){
        if(actor.role!=='admin')return reply(res,403,{error:'Bare den tilkoblede Codex-brukeren kan stoppe AI-arbeidet.'});
        const c=saved.conversations.find(c=>c.id===active.get(data.projectId??'shared-world'));
        if(workerEnabled){for(const j of saved.jobs.filter(j=>j.projectId===(data.projectId??'shared-world')&&j.status==='queued'))j.status='interrupted';const j=saved.jobs.find(j=>j.id===c?.currentJobId&&j.status==='running');if(j)j.cancelRequested=true;if(!c?.turnId){commit();return reply(res,200,{ok:true});}}
        if(!c?.turnId)return reply(res,409,{error:'Codex starter fortsatt. Prøv Stopp igjen om et øyeblikk.'});
        await (c.workerVersion===1?writerBridge:bridge).stop(c.threadId,c.turnId);return reply(res,200,{ok:true});
      }
    }
    const files={'/':['index.html','text/html'],'/app.js':['app.js','text/javascript'],'/style.css':['style.css','text/css']};
    if(req.method==='GET'&&files[url.pathname]){const [name,type]=files[url.pathname];res.writeHead(200,{'Content-Type':type+'; charset=utf-8'});return res.end(readFileSync(join(HERE,'dist',name)));}
    reply(res,404,{error:'Fant ikke siden.'});
  }catch{if(!res.headersSent)reply(res,400,{error:'Forespørselen kunne ikke behandles.'});else res.end();}
}
const server=http.createServer((req,res)=>handleRequest(req,res,ORIGIN));
const tailscaleBackend=tailscaleOrigin?http.createServer((req,res)=>handleRequest(req,res,tailscaleOrigin,true)):null;
tailscaleBackend?.listen(PORT,'127.0.0.1');
server.listen(PORT,HOST,()=>console.log(`Fjordly verksted: ${ORIGIN} (${OWNER}, ${LAN?'lokalnett med tilgangslenke':'kun denne Mac-en'})`));
try{await bridge.start();if(writerBridge)await writerBridge.start();try{modelCatalog=await bridge.models();}catch{modelCatalog=[];}ready=true;connection=workerEnabled?'Codex tilkoblet · kodearbeider aktiv':'Codex tilkoblet · personlig ChatGPT-innlogging';broadcast();pumpJobs();}
catch{connection='Åpne Codex og logg inn med din egen ChatGPT-konto. Start deretter portalen på nytt.';bridge.close();writerBridge?.close();broadcast();}
function shutdown(){shuttingDown=true;void remoteStudio.shutdown();previews.close();previewBridge.close();clearTimeout(flushTimer);for(const id of active.keys())failTurn(id,'Portalen ble avsluttet.');bridge.close();writerBridge?.close();for(const res of streams.keys())res.end();tailscaleBackend?.close();server.close(()=>process.exit(0));setTimeout(()=>process.exit(0),1500).unref();}
process.on('SIGTERM',shutdown);process.on('SIGINT',shutdown);
