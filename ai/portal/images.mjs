import {existsSync,mkdirSync,readFileSync,writeFileSync,renameSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
export const MAX_IMAGE_BYTES=8*1024*1024;
export const MAX_IMAGES=4;
const PROJECT_QUOTA=200*1024*1024;
function decode(dataUrl){
  if(typeof dataUrl!=='string'||dataUrl.length>Math.ceil(MAX_IMAGE_BYTES/3)*4+64)throw Error('Bildet må være på høyst 8 MB.');
  const match=/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if(!match)throw Error('Velg et PNG-, JPEG- eller WebP-bilde.');
  const bytes=Buffer.from(match[2],'base64');
  if(!bytes.length||bytes.length>MAX_IMAGE_BYTES||bytes.toString('base64')!==match[2])throw Error('Ugyldig bilde eller bilde større enn 8 MB.');
  const mime=match[1];
  const valid=mime==='image/png'?bytes.length>=33&&bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))&&bytes.toString('ascii',12,16)==='IHDR':mime==='image/jpeg'?bytes.length>=4&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes.at(-2)===255&&bytes.at(-1)===217:bytes.length>=20&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
  if(!valid)throw Error('Filen har ikke et gyldig bildeformat.');
  return {bytes,mime};
}
export class ImageStore{
  constructor(root){this.root=join(root,'images');mkdirSync(this.root,{recursive:true,mode:0o700});this.index=join(this.root,'index.json');this.images=existsSync(this.index)?JSON.parse(readFileSync(this.index,'utf8')):[];}
  save(){writeFileSync(this.index+'.tmp',JSON.stringify(this.images,null,2),{mode:0o600});renameSync(this.index+'.tmp',this.index);}
  public(image){return {id:image.id,name:image.name,mime:image.mime,size:image.size,url:'/api/images/'+image.id};}
  path(image){return join(this.root,image.id);}
  get(id){return this.images.find(image=>image.id===id);}
  add(projectId,authorId,input){
    const {bytes,mime}=decode(input.dataUrl);
    if(this.images.filter(i=>i.projectId===projectId).reduce((sum,i)=>sum+i.size,0)+bytes.length>PROJECT_QUOTA)throw Error('Prosjektet har nådd bildegrensen på 200 MB.');
    const name=typeof input.name==='string'?input.name.replace(/[\x00-\x1f\x7f/\\]/g,'_').slice(0,120):'Bilde';
    const image={id:randomUUID(),projectId,authorId,name:name||'Bilde',mime,size:bytes.length,at:new Date().toISOString()};
    writeFileSync(this.path(image),bytes,{mode:0o600,flag:'wx'});
    this.images.push(image);
    try{this.save();}catch(error){this.images.pop();unlinkSync(this.path(image));throw error;}
    return this.public(image);
  }
  resolve(ids,projectId){
    if(ids===undefined)return [];
    if(!Array.isArray(ids)||ids.length>MAX_IMAGES||new Set(ids).size!==ids.length)throw Error('Du kan legge ved inntil fire forskjellige bilder.');
    return ids.map(id=>{const image=typeof id==='string'&&this.get(id);if(!image||image.projectId!==projectId)throw Error('Bildet finnes ikke i dette prosjektet.');return image;});
  }
}
