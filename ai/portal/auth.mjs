import { readFileSync, existsSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
const secret=()=>randomBytes(24).toString('hex');
const sessionKey=token=>createHash('sha256').update(token||'').digest('hex');
function equal(a,b){const x=Buffer.from(a||''),y=Buffer.from(b||'');return x.length===y.length&&timingSafeEqual(x,y);}
export function cookies(req){return Object.fromEntries((req.headers.cookie||'').split(';').map(x=>x.trim().split(/=(.*)/s).slice(0,2)).filter(x=>x.length===2));}
export function canAccess(actor,project){return actor.role==='admin'||project.owner==='shared'||project.owner===actor.id;}
export class PortalAuth {
  constructor(root,owner){
    this.file=join(root,'users.json');this.sessions=new Map();this.attempts=new Map();
    this.users=existsSync(this.file)?JSON.parse(readFileSync(this.file,'utf8')):[
      {id:'administrator',name:owner,role:'admin',setupToken:secret()},
      {id:'playera',name:'Spiller A',role:'member',setupToken:secret()},
      {id:'playerb',name:'Spiller B',role:'member',setupToken:secret()},
    ];this.save();
    this.sessionFile=join(root,'sessions.json');
    this.sessions=new Map(existsSync(this.sessionFile)?JSON.parse(readFileSync(this.sessionFile,'utf8')):[]);
    this.saveSessions();
  }
  save(){writeFileSync(this.file+'.tmp',JSON.stringify(this.users,null,2),{mode:0o600});renameSync(this.file+'.tmp',this.file);}
  saveSessions(){
    for(const [key,session] of this.sessions)if(!Number.isFinite(session.expires)||session.expires<=Date.now()||!this.users.some(u=>u.id===session.user))this.sessions.delete(key);
    writeFileSync(this.sessionFile+'.tmp',JSON.stringify([...this.sessions]),{mode:0o600});renameSync(this.sessionFile+'.tmp',this.sessionFile);
  }
  authenticate(req,accessKey){
    const c=cookies(req);
    if(accessKey&&equal(c.fjordly_access,accessKey))return this.users.find(u=>u.id==='administrator');
    const session=this.sessions.get(sessionKey(c.fjordly_session));if(!session)return null;
    if(session.expires<=Date.now()){this.sessions.delete(sessionKey(c.fjordly_session));this.saveSessions();return null;}
    return this.users.find(u=>u.id===session.user);
  }
  issue(user){const token=secret();this.sessions.set(sessionKey(token),{user:user.id,expires:Date.now()+8*3600*1000});this.saveSessions();return `fjordly_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`;}
  rateLimit(ip){
    const now=Date.now();for(const [key,a] of this.attempts)if(a.reset<now)this.attempts.delete(key);
    const a=this.attempts.get(ip)||{count:0,reset:now+60000};a.count++;this.attempts.set(ip,a);
    if(a.count>8)throw Error('Vent ett minutt før du prøver igjen.');
  }
  login(data,ip){
    this.rateLimit(ip);
    if(typeof data.password!=='string'||data.password.length>200)throw Error('Feil brukernavn eller passord.');
    const u=this.users.find(u=>(u.username||u.id)===String(data.username||'').trim().toLowerCase());
    const hash=scryptSync(data.password,u?.salt||'unknown-account',64).toString('hex');
    if(!u?.passwordHash||!equal(hash,u.passwordHash))throw Error('Feil brukernavn eller passord.');
    return u;
  }
  setup(data,ip){
    this.rateLimit(ip);const u=this.users.find(u=>u.id===data.username);
    if(!u?.setupToken||!equal(u.setupToken,data.token))throw Error('Oppsettlenken er ugyldig eller allerede brukt.');
    if(typeof data.password!=='string'||data.password.length<10||data.password.length>200)throw Error('Bruk et passord eller en passordsetning på minst 10 tegn.');
    u.salt=secret();u.passwordHash=scryptSync(data.password,u.salt,64).toString('hex');delete u.setupToken;
    for(const [key,s] of this.sessions)if(s.user===u.id)this.sessions.delete(key);
    this.saveSessions();this.save();return u;
  }
  logout(req){this.sessions.delete(sessionKey(cookies(req).fjordly_session));this.saveSessions();}
  list(){return this.users.map(u=>({id:u.id,username:u.username||u.id,name:u.name,role:u.role,ready:!!u.passwordHash,setupPath:u.setupToken?`/setup?user=${u.id}&token=${u.setupToken}`:null}));}
}
