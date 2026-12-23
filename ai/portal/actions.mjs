import {randomUUID} from 'node:crypto';
export function addAction(saved,conversation,message){
 const existing=saved.actions.find(a=>a.messageId===message.id);if(existing)return existing;
 const action={id:randomUUID(),projectId:conversation.projectId,conversationId:conversation.id,messageId:message.id,text:message.text||'Idé fra vedlagt bilde',kind:'pending',authorId:message.authorId,author:message.author,createdAt:message.at,revision:null,receipts:[],events:[{type:'saved',actorId:message.authorId,at:message.at}]};
 saved.actions.unshift(action);return action;
}
export function codeAction(action,revision,actor){
 if(action.kind&&action.kind!=='action')throw Error('Bare vurderte spillendringer kan få kodestatus.');
 if(action.revision===revision)return;
 action.revision=revision;action.events.push({type:revision?'coded':'saved',revision,actorId:actor.id,at:new Date().toISOString()});
}
export function receiveAction(action,revision,actor){
 if(action.kind&&action.kind!=='action')throw Error('Bare vurderte spillendringer kan få mottaksstatus.');
 if(!revision||action.revision!==revision)throw Error('Handlingen har fått en annen kodeversjon. Hent på nytt.');
 if(!action.receipts.some(r=>r.actorId===actor.id&&r.revision===revision)){
  const receipt={actorId:actor.id,revision,at:new Date().toISOString()};action.receipts.push(receipt);action.events.push({type:'received',...receipt});
 }
}
export function publicAction(action,actor,jobs=[]){
 const received=!!action.revision&&action.receipts.some(r=>r.actorId===actor.id&&r.revision===action.revision);
 const job=jobs.findLast(j=>j.projectId===action.projectId&&(j.messageId===action.messageId||j.actionIds?.includes(action.id)));
 const done=!!action.revision||!!action.completion;
 const workStatus=job?.status==='running'?'working':job?.status==='failed'?'failed':done?'done':'idle';
 return {...action,workStatus,workError:workStatus==='failed'?job.error||'Arbeidet feilet. Se samtalen.':null,receipts:action.receipts.filter(r=>r.actorId===actor.id),events:actor.role==='admin'?action.events:action.events.filter(e=>e.type!=='received'||e.actorId===actor.id),kind:action.kind||'action',status:action.kind==='meta'?(action.completion?'meta-completed':'meta-received'):action.kind&&action.kind!=='action'?null:received?'received':action.revision?'coded':'saved'};
}

export function summarizeAction(action,text,actorId){
 const summary=typeof text==='string'?text.replace(/\s+/g,' ').trim():'';
 if(!summary||summary.length>160)throw Error('Oppsummeringen må være én kort setning på høyst 160 tegn.');
 if(action.summary===summary)return;
 action.summary=summary;action.events.push({type:'summarized',summary,actorId,at:new Date().toISOString()});
}
export function assistantSummary(text){
 const match=text?.match(/^Kort forståelse:\s*(.+)$/m);
 return match&&match[1].trim().length<=160?match[1].trim():null;
}

export function setActionKind(action,kind,actor){
 if(!['action','meta','command'].includes(kind))throw Error('Velg handling eller metatanke.');
 if((action.kind||'action')===kind)return;
 action.kind=kind;action.revision=null;delete action.completion;
 action.events.push({type:'kindChanged',kind,actorId:actor.id,at:new Date().toISOString()});
}

export function assistantKind(text){
 const match=text?.match(/^Type: (spillendring|metatanke|arbeidskommando|uavklart)[ \t]*$/m);
 return match?{spillendring:'action',metatanke:'meta',arbeidskommando:'command',uavklart:'pending'}[match[1]]:null;
}
export function classifyAction(action,text){
 const kind=assistantKind(text);
 if(!kind||kind==='pending')return false;
 setActionKind(action,kind,{id:'codex'});
 action.classifiedBy='codex';return true;
}

// Legacy action entries predate classification; the UI has always treated them as actions.
export function normalizeLegacyActionKinds(actions){
 let changed=false;
 for(const action of actions)if(action.kind==null){action.kind='action';changed=true;}
 return changed;
}
export function openWorkerActions(actions,projectId){
 return actions.filter(a=>a.projectId===projectId&&!a.revision&&['action','pending'].includes(a.kind??'action')).map(a=>({id:a.id,text:a.text,summary:a.summary,author:a.author}));
}

export function completeMetaAction(action,revision,files,actor){
 if(action.kind!=='meta'||!revision||!Array.isArray(files)||!files.length)throw Error('Metatanken krever dokumentert gjennomføring.');
 action.completion={revision,files,actorId:actor.id,at:new Date().toISOString()};
 action.events.push({type:'metaCompleted',...action.completion});
}
