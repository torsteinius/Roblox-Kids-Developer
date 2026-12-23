import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,readFile,readdir,lstat,writeFile,rm,rename,access} from 'node:fs/promises';
import {join,extname} from 'node:path';
const exec=promisify(execFile);
const allowed=new Set(['.luau','.lua','.json','.toml','.md','.rbxl','.rbxlx','.rbxm','.rbxmx']);
const excluded=new Set(['references','backups','build','node_modules']);
export const gameBindings={};

// Each repository contains only a bounded project snapshot, never portal state or credentials.
export class ProjectVersions {
 constructor({data,workspace,bindings=gameBindings,commitSources=false}){this.data=data;this.workspace=workspace;this.bindings=bindings;this.commitSources=commitSources;this.busy=new Set();}
 repo(id){if(!/^[a-z0-9-]+$/.test(id))throw Error('Ugyldig prosjekt.');return join(this.data,'versions',id);}
 async git(repo,args,binary=false){
  const env={...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0',GIT_AUTHOR_NAME:'Fjordly',GIT_AUTHOR_EMAIL:'fjordly@localhost',GIT_COMMITTER_NAME:'Fjordly',GIT_COMMITTER_EMAIL:'fjordly@localhost'};
  for(const key of Object.keys(env))if(key.startsWith('GIT_')&&!['GIT_CONFIG_NOSYSTEM','GIT_CONFIG_GLOBAL','GIT_TERMINAL_PROMPT','GIT_AUTHOR_NAME','GIT_AUTHOR_EMAIL','GIT_COMMITTER_NAME','GIT_COMMITTER_EMAIL'].includes(key))delete env[key];
  const {stdout}=await exec('/usr/bin/git',['-c','core.hooksPath=/dev/null','-c','commit.gpgsign=false',...args],{cwd:repo,env,encoding:binary?'buffer':'utf8',maxBuffer:256*1024*1024,timeout:60000});return stdout;
 }
 async exists(repo){try{await access(join(repo,'.git'));return true;}catch{return false;}}
 async list(project){
  const repo=this.repo(project.id);const game=this.bindings[project.id];
  if(!await this.exists(repo))return {versions:[],scope:game?'game':'plan'};
  let out;try{out=await this.git(repo,['log','--format=%H%x09%cI%x09%s']);}catch(error){if(error.code===128)return {versions:[],scope:game?'game':'plan'};throw error;}
  return {scope:game?'game':'plan',versions:out.trim().split('\n').filter(Boolean).map(line=>{const [id,at,...label]=line.split('\t');return {id,at,label:label.join(' ')};})};
 }
 async commitSource(game,label){
  const root=join(this.workspace,'projects',game);
  if(!(await lstat(root)).isDirectory())throw Error('Spillmappen må være en lokal mappe.');
  if(!await this.exists(root)){
   await this.git(root,['init','--quiet','--template=','--initial-branch=main']);
  }
  if(!(await lstat(join(root,'.git'))).isDirectory())throw Error('Spillet må ha et eget lokalt Git-repo.');
  if((await this.git(root,['remote'])).trim())throw Error('Spillrepoet må være uten eksterne Git-tilkoblinger.');
  if((await this.git(root,['diff','--cached','--name-only'])).trim())throw Error('Spillrepoet har allerede klargjorte filer. Fullfør den lokale commiten først.');

  const paths=['.gitignore','README.md','AGENTS.md','default.project.json',
   ':(glob)**/*.luau',':(glob)**/*.lua',':(glob)**/*.project.json',':(glob)docs/**/*.md',
   ':(exclude,glob)**/.*/**',':(exclude,glob)**/build/**',':(exclude,glob)**/dist/**',
   ':(exclude,glob)**/backups/**',':(exclude,glob)**/references/**',
   ':(exclude,glob)**/node_modules/**',':(exclude,glob,icase)**/*secret*',
   ':(exclude,glob,icase)**/*credentials*'];
  const candidates=await this.git(root,['ls-files','-z','--cached','--others','--exclude-standard','--',...paths]);
  const files=[...new Set(candidates.split('\0').filter(Boolean))];
  if(files.length){
   await this.git(root,['--literal-pathspecs','add','-A','--',...files]);
   if((await this.git(root,['diff','--cached','--name-only'])).trim()){
    await this.git(root,['commit','--quiet','-m',label]);
   }
  }
  return (await this.git(root,['rev-parse','--verify','--quiet','HEAD']).catch(error=>{
   if(error.code===1)return '';
   throw error;
  })).trim()||null;
 }
 async capture(project,{actor='Fjordly',reason='Lagre versjon'}={}){
  const id=project.id,repo=this.repo(id);if(this.busy.has(id))throw Error('En versjon lagres allerede. Prøv igjen om litt.');
  this.busy.add(id);
  const pending=join(repo,'pending');
  try{
   await mkdir(repo,{recursive:true,mode:0o700});
   if(!await this.exists(repo))await this.git(repo,['init','--quiet']);
   await rm(pending,{recursive:true,force:true});await mkdir(pending,{mode:0o700});
   await writeFile(join(pending,'project.json'),JSON.stringify(project,null,2)+'\n',{mode:0o600});
   const observations=[];
   const copy=async(source,target)=>{
    const before=await lstat(source);
    if(before.isSymbolicLink())throw Error('Symbolske lenker støttes ikke i prosjektversjoner.');
    if(before.isDirectory()){
     await mkdir(target,{recursive:true,mode:0o700});
     for(const name of (await readdir(source)).sort()){
      if(name.startsWith('.')||excluded.has(name))continue;
      const path=join(source,name),stat=await lstat(path);
      if(stat.isDirectory()||allowed.has(extname(name)))await copy(path,join(target,name));
     }
    }else if(before.isFile()){
     if(before.size>128*1024*1024)throw Error('En prosjektfil er for stor for denne versjoneringspiloten.');
     await writeFile(target,await readFile(source),{mode:0o600});
    }else throw Error('Ustøttet filtype.');
    observations.push([source,before]);
   };
   const game=this.bindings[id];
   if(game){
    await copy(join(this.workspace,'projects',game),join(pending,'projects',game));
    const framework=join(this.workspace,'framework');
    try{await access(framework);await copy(framework,join(pending,'framework'));}catch(e){if(e.code!=='ENOENT')throw e;}
    const tests=join(this.workspace,'tests',game);try{await access(tests);await copy(tests,join(pending,'tests',game));}catch(e){if(e.code!=='ENOENT')throw e;}
   }
   const portalDocs=join(this.data,'projects',id);
   for(const name of ['README.md','AGENTS.md','docs']){
    const source=join(portalDocs,name);try{await access(source);await mkdir(join(pending,'portal-project'),{recursive:true,mode:0o700});await copy(source,join(pending,'portal-project',name));}catch(e){if(e.code!=='ENOENT')throw e;}
   }
   for(const name of ['README.md','coding-standard.md','version-control.md','project-template.md','local-studio-workflow.md']){
    const source=join(this.workspace,'documentation',name);try{await access(source);await mkdir(join(pending,'documentation'),{recursive:true,mode:0o700});await copy(source,join(pending,'documentation',name));}catch(e){if(e.code!=='ENOENT')throw e;}
   }
   for(const [path,before] of observations){const after=await lstat(path);if(after.mtimeMs!==before.mtimeMs||after.size!==before.size||after.ino!==before.ino)throw Error('Filene ble endret under lagring. Prøv igjen.');}
   // Only a completely collected snapshot replaces the staging tree. HEAD stays intact on errors.
   await rm(join(repo,'content'),{recursive:true,force:true});await rename(pending,join(repo,'content'));
   await this.git(repo,['add','-A','--','content']);
   const changed=(await this.git(repo,['diff','--cached','--name-only'])).trim();
   const label=`${reason} · ${actor}`.replace(/[\r\n\t\x00-\x1f]/g,' ').slice(0,180);
   if(changed)await this.git(repo,['commit','--quiet','-m',label]);
   const sourceRevision=game&&this.commitSources?await this.commitSource(game,label):null;
   const listing=await this.list(project);return {...listing,created:!!changed,sourceRevision,version:listing.versions[0]||null};
  }finally{await rm(pending,{recursive:true,force:true});this.busy.delete(id);}
 }
 async archive(project,revision){
  if(!/^[a-f0-9]{40}$/.test(revision))throw Error('Ugyldig versjon.');
  const repo=this.repo(project.id);if(!await this.exists(repo))throw Error('Versjonen finnes ikke.');
  // Require a commit in this project's own history; never accept arbitrary Git expressions.
  const commits=(await this.git(repo,['rev-list','HEAD'])).trim().split('\n');
  if(!commits.includes(revision))throw Error('Versjonen finnes ikke.');
  return this.git(repo,['archive','--format=zip',revision+':content'],true);
 }
}
