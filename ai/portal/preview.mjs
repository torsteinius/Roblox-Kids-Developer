import {spawn} from 'node:child_process';
import {readFileSync,writeFileSync,renameSync,mkdirSync,statSync,existsSync} from 'node:fs';
import {join} from 'node:path';

// Trusted, local configuration only. Never accept places, paths, or tools from HTTP.
export function loadPreviewBindings(data) {
  const file=join(data,'preview-bindings.json');
  return existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{};
}
export class PreviewBridge {
  constructor(script,python='/usr/bin/python3'){this.script=script;this.python=python;}
  capture(place) {
    if(this.pending)return Promise.reject(Error('Capture already running'));
    if(!this.child){
      const child=this.child=spawn(this.python,['-u',this.script],{stdio:['pipe','pipe','ignore']});
      let buffer='';child.stdout.setEncoding('utf8');
      child.stdout.on('data',chunk=>{
        buffer+=chunk;
        if(buffer.length>24*1024*1024){this.close();return;}
        const end=buffer.indexOf('\n');if(end<0)return;
        const line=buffer.slice(0,end);buffer=buffer.slice(end+1);
        const job=this.pending;if(!job)return;
        clearTimeout(job.timer);this.pending=null;
        try{job.resolve(JSON.parse(line));}catch{job.reject(Error('Invalid preview response'));}
      });
      const ended=()=>{if(this.child===child){this.child=null;this.fail();}};
      child.on('error',ended);child.on('exit',ended);child.stdin.on('error',()=>this.close());
    }
    clearTimeout(this.idleTimer);
    return new Promise((resolve,reject)=>{
      this.pending={resolve,reject,timer:setTimeout(()=>this.close(),35000)};
      this.child.stdin.write(JSON.stringify({place})+'\n');
    }).finally(()=>{this.idleTimer=setTimeout(()=>this.close(),60000);this.idleTimer.unref();});
  }
  fail(){if(this.pending){clearTimeout(this.pending.timer);this.pending.reject(Error('Preview disconnected'));this.pending=null;}}
  close(){clearTimeout(this.idleTimer);const child=this.child;this.child=null;if(child)child.kill('SIGTERM');this.fail();}
}
function imageMime(bytes){
 if(bytes?.subarray(0,8).toString('hex')==='89504e470d0a1a0a')return 'image/png';
 if(bytes?.subarray(0,3).toString('hex')==='ffd8ff')return 'image/jpeg';
 return null;
}
const allowed=new Set(['Example-A.rbxlx','Example-B.rbxlx']);
const reasons={not_open:'Åpne dette prosjektet i Roblox Studio på Mac Studio for nye bilder.',capture_failed:'Studio leverer ikke nye bilder. Vinduet må være synlig, og Mac Studio må være våken.'};
export class PreviewStore {
  constructor({data,bindings,capture,now=Date.now,interval=10000}){
    this.directory=join(data,'previews');mkdirSync(this.directory,{recursive:true,mode:0o700});
    this.capture=capture;this.now=now;this.interval=interval;this.entries=new Map();this.busy=false;this.closed=false;
    for(const [id,binding] of Object.entries(bindings)){
      if(!/^[a-z0-9-]+$/.test(id)||!allowed.has(binding.place))throw Error('Invalid local preview binding');
      const entry={place:binding.place,updatedAt:null,mode:null,reason:null,nextAttempt:0,inFlight:false,source:'saved'};
      try{
        const persisted=JSON.parse(readFileSync(join(this.directory,id+'.json'),'utf8'));
        if(persisted.place===binding.place){entry.bytes=readFileSync(join(this.directory,id+'.image'));entry.updatedAt=persisted.updatedAt;entry.mode=persisted.mode;}
      }catch{}
      if(!entry.bytes&&binding.seed&&existsSync(binding.seed)){
        entry.bytes=readFileSync(binding.seed);entry.updatedAt=statSync(binding.seed).mtime.toISOString();
      }
      this.entries.set(id,entry);
    }
  }
  status(id){
    const e=this.entries.get(id);
    if(!e)return {state:'unlinked',hasImage:false,updatedAt:null,message:'Dette prosjektet har ikke en koblet spillvisning ennå.'};
    if(!this.closed&&!this.busy&&this.now()>=e.nextAttempt)this.update(id,e);
    const fresh=e.source==='studio'&&e.updatedAt&&this.now()-Date.parse(e.updatedAt)<25000;
    return {state:e.reason?'stale':fresh?'live':e.inFlight?'loading':'saved',hasImage:!!e.bytes,updatedAt:e.updatedAt,mode:e.mode,
      updating:e.inFlight,intervalSeconds:this.interval/1000,
      message:e.reason?reasons[e.reason]:fresh?'Oppdateres fra Roblox Studio':e.inFlight?'Henter bilde fra Roblox Studio …':'Sist lagrede forhåndsvisning'};
  }
  async update(id,e){
    this.busy=true;e.inFlight=true;
    try{
      const result=await this.capture(e.place);
      if(this.closed)return;
      if(!result.ok){e.reason=result.reason==='not_open'?'not_open':'capture_failed';return;}
      const bytes=Buffer.from(result.data,'base64');
      if(!imageMime(bytes)||result.mime!==imageMime(bytes)||bytes.length>16*1024*1024)throw Error('Invalid image');
      e.bytes=bytes;e.updatedAt=new Date(this.now()).toISOString();e.mode=result.mode==='Edit'?'Edit':'Client';e.source='studio';e.reason=null;
      const file=join(this.directory,id+'.image');writeFileSync(file+'.tmp',bytes,{mode:0o600});renameSync(file+'.tmp',file);
      const meta=join(this.directory,id+'.json');writeFileSync(meta+'.tmp',JSON.stringify({place:e.place,updatedAt:e.updatedAt,mode:e.mode}),{mode:0o600});renameSync(meta+'.tmp',meta);
    }catch{e.reason='capture_failed';}
    finally{e.inFlight=false;e.nextAttempt=this.now()+this.interval;this.busy=false;}
  }
  image(id){return this.entries.get(id)?.bytes;}
  mime(id){return imageMime(this.image(id));}
  close(){this.closed=true;}
}
