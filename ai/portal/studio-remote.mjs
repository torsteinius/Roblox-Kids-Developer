import http from 'node:http';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

const MAX_REPLY=4*1024*1024;
export {validInput} from '../studio-remote/input.mjs';
import {validInput} from '../studio-remote/input.mjs';
export function loadStudioConfig(data){
  try{
    const c=JSON.parse(readFileSync(join(data,'studio-remote.json'),'utf8'));
    if(c.enabled!==true||!/^\/Users\/Shared\/FjordlyStudio-[a-z0-9-]+\/bridge\.sock$/.test(c.socketPath)||!/^[a-z0-9-]+$/.test(c.projectId))return null;
    return {socketPath:c.socketPath,projectId:c.projectId};
  }catch{return null;}
}
export function socketCall(config,command,args={}){
  return new Promise((resolve,reject)=>{
    const req=http.request({socketPath:config.socketPath,path:'/',method:'POST',headers:{'Content-Type':'application/json'},timeout:8000},res=>{
      const chunks=[];let size=0;
      res.on('data',b=>{size+=b.length;if(size>MAX_REPLY)req.destroy(Error('Svar for stort.'));else chunks.push(b);});
      res.on('end',()=>{try{const value=JSON.parse(Buffer.concat(chunks));if(res.statusCode!==200||!value.ok)reject(Error(value.error||'Studio svarte ikke.'));else resolve(value);}catch(error){reject(error);}});
    });
    req.on('timeout',()=>req.destroy(Error('Studio svarte ikke i tide.')));req.on('error',reject);
    req.end(JSON.stringify({command,...args}));
  });
}

// One controller, bound to a portal login AND one tab's random lease. No OS session
// or socket path is ever selected by the browser. Pilot intentionally admin-only.
export class StudioRemote {
  constructor(config,{call=socketCall,now=Date.now}={}){this.config=config;this.call=call;this.now=now;this.lease=null;this.opening=false;this.busy=false;}
  async status(projectId){
    if(!this.config||this.config.projectId!==projectId)return {configured:false,ready:false,message:'Studio-styring er ikke satt opp for dette prosjektet. En egen Mac-bruker må klargjøres først.'};
    try{const s=await this.call(this.config,'status');return {configured:true,ready:!!s.ready,busy:!!this.lease&&this.lease.expires>this.now(),message:s.message||'Klar for tilkobling.'};}
    catch{return {configured:true,ready:false,message:'Studio-hjelperen er ikke tilkoblet. Start den i den egne Mac-brukerkontoen.'};}
  }
  check(projectId,actor,lease){
    if(!this.config||this.config.projectId!==projectId)throw Error('Studio er ikke konfigurert for prosjektet.');
    if(!this.lease||this.lease.actor!==actor||this.lease.id!==lease||this.lease.expires<=this.now())throw Error('Tilkoblingen er avsluttet. Åpne Studio på nytt.');
    this.lease.expires=this.now()+12000;
  }
  async open(projectId,actor){
    if(!this.config||this.config.projectId!==projectId)throw Error('Studio er ikke konfigurert for prosjektet.');
    if(this.opening||this.lease&&this.lease.expires>this.now())throw Error('Studio styres allerede fra en annen fane.');
    this.opening=true;
    try{
      await this.call(this.config,'stop');
      await this.call(this.config,'start');
      this.lease={id:randomUUID(),actor,expires:this.now()+12000};return {lease:this.lease.id};
    }finally{this.opening=false;}
  }
  async frame(projectId,actor,lease){
    this.check(projectId,actor,lease);
    const result=await this.call(this.config,'frame');
    const bytes=Buffer.from(result.jpeg||'','base64');
    if(bytes.length<4||bytes.length>3*1024*1024||bytes[0]!==255||bytes[1]!==216)throw Error('Venter på et ferskt Studio-bilde.');
    return {bytes,controllable:result.controllable===true,at:result.at};
  }
  async input(projectId,actor,lease,events){
    this.check(projectId,actor,lease);
    if(!Array.isArray(events)||events.length<1||events.length>32||events.some(e=>!validInput(e)))throw Error('Ugyldig kontroll.');
    if(this.busy)throw Error('Vent på forrige kontroll.');
    this.busy=true;try{return await this.call(this.config,'input',{events});}finally{this.busy=false;}
  }
  async close(projectId,actor,lease){
    this.check(projectId,actor,lease);
    // Keep the lease until stop completes, so a late stop cannot stop a new owner.
    try{await this.call(this.config,'stop');}finally{this.lease=null;}
  }
  async shutdown(){try{if(this.config&&this.lease)await this.call(this.config,'stop');}catch{}this.lease=null;}
}
