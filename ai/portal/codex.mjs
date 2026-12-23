import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { EventEmitter } from 'node:events';

// Local personal client. Never forward raw app-server events to a browser.
export class CodexBridge extends EventEmitter {
  constructor({ binary, cwd, writable=false }) {
    super(); this.writable=writable; this.writeRoots=new Map(); this.binary = binary; this.cwd = cwd; this.nextId = 1; this.pending = new Map();
  }
  async start() {
    const env = { ...process.env };
    for (const name of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN']) delete env[name];
    const base = ['-c', 'forced_login_method="chatgpt"', '-c', 'model_provider="openai"'];
    const args = [...base, '-c', 'web_search="disabled"', '-c', 'sandbox_mode="read-only"'];
    for (const name of ['apps','plugins','hooks','shell_tool','unified_exec','browser_use','computer_use','image_generation','multi_agent','code_mode','code_mode_host','skill_search']) if(!writableFeature(name,this.writable))args.push('--disable', name);
    if(this.writable)args.push('--enable','shell_tool','--enable','unified_exec','--enable','code_mode','--enable','code_mode_host');
    for (const name of ["node_repl","computer-use","Roblox_Studio"]) args.push("-c", `mcp_servers.${name}.enabled=false`, "-c", `mcp_servers.${name}.command="/usr/bin/false"`);
    args.push('app-server', '--listen', 'stdio://');
    this.child = spawn(this.binary, args, {cwd:this.cwd, env, stdio:['pipe','pipe','pipe']});
    this.child.stderr.on('data', () => {}); // May contain private host details. Not exposed or persisted.
    this.child.on('error', e => this.fail(e));
    this.child.on('exit', () => this.fail(new Error('Codex-forbindelsen ble avsluttet. Start portalen på nytt.')));
    createInterface({input:this.child.stdout}).on('line', line => {
      try { this.receive(JSON.parse(line)); } catch { this.fail(new Error('Ugyldig svar fra Codex.')); }
    });
    await this.request('initialize', {clientInfo:{name:'fjordly_local_portal',title:'Fjordly verksted',version:'0.1.0'}});
    this.write({method:'initialized',params:{}});
    const {account} = await this.request('account/read', {refreshToken:false});
    if (account?.type !== 'chatgpt') throw new Error('Logg inn i Codex med din egen ChatGPT-konto først. API-innlogging støttes ikke her.');
    this.account = account;
  }
  write(message) { this.child.stdin.write(JSON.stringify(message)+'\n'); }
  request(method, params) {
    return new Promise((resolve,reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Tidsavbrudd: ${method}`)); }, 30000);
      this.pending.set(id,{resolve,reject,timer}); this.write({id,method,params});
    });
  }
  receive(message) {
    if (message.id !== undefined && message.method) {
      // This first version grants no tool approvals or additional permissions.
      this.write({id:message.id,error:{code:-32601,message:'This local planning client does not grant tool permissions.'}});
      return;
    }
    if (message.id !== undefined) {
      const pending = this.pending.get(message.id); if (!pending) return;
      clearTimeout(pending.timer); this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message)); else pending.resolve(message.result);
      return;
    }
    this.emit('notification',message);
  }
  fail(error) {
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(error); }
    this.pending.clear(); this.emit('disconnect',error);
  }
  async models() {
    const models=[], seen=new Set();let cursor;
    do {
      const page=await this.request('model/list',{limit:100,includeHidden:false,...(cursor?{cursor}:{})});
      for(const m of page.data||[])if(!m.hidden&&typeof m.model==='string'&&!models.some(x=>x.model===m.model))models.push({model:m.model,name:m.displayName||m.model,effort:m.defaultReasoningEffort,modalities:m.inputModalities||['text','image']});
      cursor=page.nextCursor;
      if(cursor&&seen.has(cursor))throw Error('Ugyldig modelliste.');
      seen.add(cursor);
    }while(cursor);
    return models;
  }
  async thread(id, instructions, cwd=this.cwd, selection={},workspace=null) {
    if(workspace&&!this.writable)throw Error('This bridge is read-only');
    const params = {...(selection.model?{model:selection.model}:{}),cwd,modelProvider:'openai',sandbox:workspace?'workspace-write':'read-only',approvalPolicy:'never',developerInstructions:instructions};
    const result=await this.request(id?'thread/resume':'thread/start', id?{...params,threadId:id,excludeTurns:true}:params);
    if(workspace)this.writeRoots.set(result.thread.id,workspace);else this.writeRoots.delete(result.thread.id);
    return result;
  }
  async send(threadId,text,imagePaths=[],selection={}) {
    // An explicit selection applies only to this turn; global configuration stays unchanged.
    const workspace=this.writeRoots.get(threadId);
    const policy=workspace?{type:'workspaceWrite',writableRoots:[workspace.root],networkAccess:false,excludeTmpdirEnvVar:true,excludeSlashTmp:true}:{type:'readOnly'};
    return this.request('turn/start',{threadId,...selection,...(workspace?{cwd:workspace.root}:{}),input:[{type:'text',text},...imagePaths.map(path=>({type:'localImage',path}))],approvalPolicy:'never',sandboxPolicy:policy});
  }
  async stop(threadId,turnId) { return this.request('turn/interrupt',{threadId,turnId}); }
  close() { this.child?.kill(); }
}

// Deliberately whitelist visible assistant messages. Never include reasoning or raw tool events.
export function publicEvent(message) {
  const p=message.params??{};
  if(message.method==='item/agentMessage/delta') return {type:'delta',threadId:p.threadId,itemId:p.itemId,text:p.delta};
  if(message.method==='item/completed' && p.item?.type==='agentMessage') return {type:'message',threadId:p.threadId,itemId:p.item.id,text:p.item.text};
  if(message.method==='turn/started') return {type:'started',threadId:p.threadId,turnId:p.turn.id};
  if(message.method==='turn/completed') return {type:'done',threadId:p.threadId,status:p.turn.status,error:p.turn.error?.message};
  return null;
}

function writableFeature(name,enabled){return enabled&&['shell_tool','unified_exec','code_mode','code_mode_host'].includes(name);}
