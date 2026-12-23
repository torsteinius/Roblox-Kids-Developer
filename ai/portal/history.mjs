import {mkdirSync,existsSync,readFileSync,openSync,writeSync,fsyncSync,closeSync} from 'node:fs';
import {join} from 'node:path';

// Private append-only record of visible portal conversations, separate from source Git.
export class ConversationHistory {
 constructor(data){this.root=join(data,'history');mkdirSync(this.root,{recursive:true,mode:0o700});this.latest=new Map();}
 file(projectId){if(!/^[a-z0-9-]+$/.test(projectId))throw Error('Ugyldig prosjekt.');return join(this.root,projectId+'.jsonl');}
 events(projectId){const file=this.file(projectId);if(!existsSync(file))return [];return readFileSync(file,'utf8').split('\n').filter(Boolean).map(line=>JSON.parse(line));}
 record(conversations){
  for(const c of conversations){
   if(!this.latest.has(c.projectId)){
    const map=new Map();for(const event of this.events(c.projectId))map.set(event.conversation.id,JSON.stringify(event.conversation));this.latest.set(c.projectId,map);
   }
   // Only public messages and explicit lifecycle/version metadata. No raw app-server events.
   const conversation={id:c.id,projectId:c.projectId,title:c.title,status:c.status,error:c.error??null,beforeVersion:c.beforeVersion??null,afterVersion:c.afterVersion??null,versionError:c.versionError??null,messages:c.messages};
   const serialized=JSON.stringify(conversation),map=this.latest.get(c.projectId);
   if(map.get(c.id)===serialized)continue;
   const fd=openSync(this.file(c.projectId),'a',0o600);
   try{const bytes=Buffer.from(JSON.stringify({recordedAt:new Date().toISOString(),conversation})+'\n');let offset=0;while(offset<bytes.length)offset+=writeSync(fd,bytes,offset,bytes.length-offset);fsyncSync(fd);}finally{closeSync(fd);}
   map.set(c.id,serialized);
  }
 }
}
