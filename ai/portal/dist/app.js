const $=id=>document.getElementById(id);
let state,selected=null,projectId=null,ownerFilter='all',csrf,posting=false;
const modelChoices=new Map();
const drafts=new Map(),lastConversation=new Map(),imageDrafts=new Map();
let uploading=false;
try{for(const [k,v] of JSON.parse(sessionStorage.getItem('fjordly-drafts')||'[]'))drafts.set(k,v);projectId=localStorage.getItem('fjordly-project');}catch{}
const draftKey=()=>`${projectId}:${selected||'new'}`;
function rememberDraft(){if(!projectId)return;drafts.set(draftKey(),$('prompt').value);try{sessionStorage.setItem('fjordly-drafts',JSON.stringify([...drafts]));}catch{}}
function restoreDraft(){$('prompt').value=drafts.get(draftKey())||'';renderImageDrafts();}
function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;}
function saveImageDrafts(){try{sessionStorage.setItem('fjordly-images-'+state.user.id,JSON.stringify([...imageDrafts]));}catch{}}
function imagePreview(image){
  const link=el('a','image-preview');link.href=image.url;link.target='_blank';link.rel='noopener';
  const img=el('img');img.src=image.url;img.alt=image.name;img.loading='lazy';link.append(img);link.title=image.name;return link;
}
function renderImageDrafts(){
  $('imageDrafts').replaceChildren(...(imageDrafts.get(draftKey())||[]).map(image=>{
    const card=el('div','image-card');card.append(imagePreview(image),el('span','image-name',image.name));
    const remove=el('button','remove-image','×');remove.type='button';remove.setAttribute('aria-label','Fjern '+image.name);remove.disabled=posting;
    remove.onclick=()=>{imageDrafts.set(draftKey(),(imageDrafts.get(draftKey())||[]).filter(i=>i.id!==image.id));saveImageDrafts();renderImageDrafts();};card.append(remove);return card;
  }));
}
function readImage(file){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('Kunne ikke lese bildet.'));reader.readAsDataURL(file);});}
async function addImages(files){
  if(uploading||posting||!projectId)return;
  files=Array.from(files);if(!files.length)return;
  const key=draftKey(),target=projectId;
  if((imageDrafts.get(key)||[]).length+files.length>4){showError('Du kan legge ved inntil fire bilder per melding.');return;}
  if(files.some(file=>!['image/png','image/jpeg','image/webp'].includes(file.type))){showError('Velg PNG, JPEG eller WebP. Eksporter HEIC-bilder som JPEG først.');return;}
  if(files.some(file=>file.size>8*1024*1024)){showError('Hvert bilde må være på høyst 8 MB.');return;}
  uploading=true;showError('');$('uploadStatus').textContent='Laster opp bilder …';render();
  try{
    for(const file of files){
      const {image}=await post('/api/images',{projectId:target,name:file.name,dataUrl:await readImage(file)});
      imageDrafts.set(key,[...(imageDrafts.get(key)||[]),image]);saveImageDrafts();renderImageDrafts();
    }
  }catch(error){showError(error.message);}finally{uploading=false;$('uploadStatus').textContent='';render();}
}
function speech(text){
  if(!('speechSynthesis' in window)){showError('Opplesing støttes ikke i denne nettleseren.');return;}
  const voice=speechSynthesis.getVoices().find(v=>v.localService && /^(nb|nn|no)(-|_)/i.test(v.lang));
  if(!voice){showError('Ingen lokal norsk stemme er tilgjengelig. Legg til en norsk systemstemme på Mac-en først.');return;}
  speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(text);u.voice=voice;u.lang=voice.lang;u.rate=.9;speechSynthesis.speak(u);
}
function showError(text){$('error').textContent=text;}
function select(id){rememberDraft();selected=id;lastConversation.set(projectId,id);restoreDraft();showError('');render();}
function selectProject(id){
  rememberDraft();if(projectId)lastConversation.set(projectId,selected);
  projectId=id;selected=lastConversation.get(id)||null;
  try{localStorage.setItem('fjordly-project',id);}catch{}
  restoreDraft();showError('');render();
}
function render(){
  if(!state?.projects)return;
  const projects=state.projects.filter(p=>ownerFilter==='all'||p.owner===ownerFilter);
  if(!projects.some(p=>p.id===projectId)){projectId=projects[0]?.id||null;selected=null;restoreDraft();}
  const project=state.projects.find(p=>p.id===projectId);
  $('modelControls').hidden=!state.canUseCodex;
  const modelKey=state.user.id+':'+draftKey();
  const modelSelect=$('modelSelect');
  modelSelect.replaceChildren(new Option('Fortsett med samtalens modell / standard for ny samtale',''),...(state.models||[]).map(m=>new Option(m.name,m.model)));
  modelSelect.value=modelChoices.get(modelKey)||'';
  modelSelect.disabled=posting||!state.ready;
  modelSelect.onchange=()=>modelChoices.set(modelKey,modelSelect.value);
  const current=state.conversations.find(c=>c.id===selected);
  $('currentModel').textContent=current?.model?' Sist brukt: '+current.model+(current.modelReasoningEffort?' · '+current.modelReasoningEffort:''):'';
  $('accounts').hidden=state.user.role!=='admin';
  $('openVersions').disabled=!project;
  $('downloads').hidden=state.user.role!=='admin';
  $('studioLink').hidden=state.user.role!=='admin';
  $('studioLink').href='/studio'+(project?'?project='+encodeURIComponent(project.id):'');
  $('composerNote').textContent=state.canUseCodex?(state.workerEnabled?'Arbeidsbestillinger utføres i valgt prosjekt. Spørsmål besvares uten bestilte kodeendringer.':'Du leser over før du sender. Forslag endrer ikke spillet automatisk.'):'Idéene lagres lokalt. Administrator kan velge å følge dem opp med Codex.';
  $('privacyNote').textContent=state.canUseCodex?'Portalen kjører lokalt. Meldinger og vedlagte bilder til Codex sendes til OpenAI via din personlige innlogging.':'Du er innlogget i den lokale portalen. Idéene dine sendes ikke automatisk til en AI-tjeneste.';
  $('howItWorks').replaceChildren(el('h3','','Fra tanke til spill'),el('p','',state.canUseCodex?(state.workerEnabled?'Velg et prosjekt og be Codex utføre endringene. Du får kildehistorikk og et Rojo-bygg når kode endres.':'Velg et prosjekt, utforsk idéer og få forslag fra Codex.'):'Velg et prosjekt, skriv eller dikter idéene dine, og lagre dem. Administrator kan hjelpe deg videre.'),el('p','','Hvert prosjekt har egen historikk. Bytting mellom prosjekter bevarer utkastene dine.'));
  $('owner').textContent=state.owner;$('avatar').textContent=state.owner[0];$('connection').textContent=state.connection;
  $('projects').replaceChildren(...projects.map(p=>{
    const button=el('button','project-button'+(p.id===projectId?' selected':''));button.setAttribute('aria-pressed',String(p.id===projectId));
    button.append(el('strong','',p.name),el('small','',state.projectOwners[p.owner]+(state.active[p.id]?' · Arbeider …':'')));
    button.onclick=()=>selectProject(p.id);return button;
  }));
  $('emptyProjects').hidden=projects.length>0;
  const conversations=state.conversations.filter(c=>c.projectId===projectId);
  $('history').replaceChildren(...conversations.map(c=>{const b=el('button',c.id===selected?'selected':'',c.title);b.onclick=()=>select(c.id);return b;}));
  $('projectTag').textContent=project?.name||'Velg prosjekt';
  $('projectOwner').textContent=project?'Prosjekteier: '+state.projectOwners[project.owner]:'';
  $('projectTitle').textContent=project?.name||'Ditt neste prosjekt';
  $('projectDescription').textContent=project?.description||'Gi prosjektet et navn og fortell hva du vil lage.';
  setPreviewProject(project);
  renderActions();
  $('welcomeDescription').textContent=project?`Fortell om noe du vil lage i ${project.name}. ${state.canUseCodex?'Codex hjelper deg å utforske idéen.':'Her samler du idéene dine.'}`:'Opprett et prosjekt for å begynne.';
  const c=conversations.find(c=>c.id===selected);
  $('welcome').hidden=!!c;$('messages').hidden=!c;
  const nearBottom=$('messages').scrollHeight-$('messages').scrollTop-$('messages').clientHeight<90;
  $('messages').replaceChildren(...(c?.messages||[]).map(m=>{
    const a=el('article','message '+m.role);const h=el('div','message-header');h.append(el('span','',m.author));const time=el('time','',new Date(m.at).toLocaleTimeString('nb-NO',{hour:'2-digit',minute:'2-digit'}));time.dateTime=m.at;h.append(time);a.append(h,el('div','message-content',m.text));
    if(m.role==='user'&&!(state.actions||[]).some(a=>a.messageId===m.id)){const actionButton=el('button','read-aloud','Legg i handlingslisten');actionButton.onclick=async()=>{try{await post('/api/actions',{projectId:c.projectId,messageId:m.id});await refresh();}catch(e){showError(e.message);}};a.append(actionButton);}
    if(m.images?.length){const list=el('div','image-list message-images');list.append(...m.images.map(imagePreview));a.append(list);}
    if(state.canUseCodex&&m.role==='user'&&m.authorId&&m.authorId!=='administrator'){const b=el('button','read-aloud','Bruk idéen i en melding');b.onclick=()=>{$('prompt').value=`Idé fra ${m.author}:\n${m.text}\n\nHjelp meg å planlegge dette.`;imageDrafts.set(draftKey(),m.images||[]);saveImageDrafts();renderImageDrafts();rememberDraft();$('prompt').focus();};a.append(b);}
    if(m.role==='assistant'&&m.text){const b=el('button','read-aloud','Les opp');b.onclick=()=>speech(m.text);a.append(b);}return a;
  }));
  if(nearBottom)$('messages').scrollTop=$('messages').scrollHeight;
  const busy=state.active[projectId],count=Object.keys(state.active).length;
  $('activity').textContent=busy?(busy===selected?'Codex arbeider i dette prosjektet …':'Codex arbeider i en annen samtale i dette prosjektet …'):(c?.status==='draft'?'Idéen er lagret. Administrator kan følge opp med Codex.':c?.status==='interrupted'?'Samtalen ble stoppet. Du kan sende en ny melding.':c?.versionError||c?.error||'');
  const queued=(state.jobs||[]).filter(j=>j.projectId===projectId&&j.status==='queued').length;if(queued)$('activity').textContent+=` · ${queued} melding(er) i kø`;
  const activeJob=(state.jobs||[]).find(j=>j.projectId===projectId&&j.status==='running');if(activeJob?.stage)$('activity').textContent+=' · '+activeJob.stage;
  const latestBuild=(state.jobs||[]).filter(j=>j.projectId===projectId&&j.artifact).at(-1);
  let buildLink=$('latestBuild');if(!buildLink){buildLink=el('a');buildLink.id='latestBuild';$('activity').after(buildLink);}buildLink.hidden=!latestBuild;if(latestBuild){buildLink.href='/api/projects/'+projectId+'/builds/'+latestBuild.id+'/download';buildLink.textContent='Hent siste Rojo-bygg · '+latestBuild.afterVersion.slice(0,8);buildLink.title='Åpne i Roblox Studio og trykk Play. Bygget er ikke spilltestet.';const buildProjectId=projectId;buildLink.onclick=e=>{e.preventDefault();downloadBuild(buildProjectId,latestBuild);};}
  $('parallelStatus').textContent=count?`${count} av ${state.maxParallel} prosjekter arbeider`:'';
  $('send').textContent=state.canUseCodex?(busy&&state.workerEnabled?'Legg i kø':'Send'):'Lagre idé';
  $('send').disabled=(state.canUseCodex&&!state.ready)||!project||(!state.workerEnabled&&(!!busy||(state.canUseCodex&&count>=state.maxParallel)))||posting||uploading;
  $('attachImage').disabled=!project||posting||uploading;renderImageDrafts();
  $('stop').hidden=!busy||!state.canUseCodex;$('newChat').disabled=!project;
}
function saveProjectDraft(){
  if(!state?.user||!$('projectDialog').open)return;
  try{sessionStorage.setItem('fjordly-project-draft-'+state.user.id,JSON.stringify({name:$('newProjectName').value,owner:$('newProjectOwner').value,description:$('newProjectDescription').value}));}catch{}
}
function clearProjectDraft(){try{sessionStorage.removeItem('fjordly-project-draft-'+state.user.id);}catch{}}
function openProjectForm(draft){
  for(const option of $('newProjectOwner').options)option.disabled=state.user.role!=='admin'&&option.value!=='shared'&&option.value!==state.user.id;
  $('projectForm').reset();const owner=draft?.owner||(ownerFilter==='all'?'shared':ownerFilter);
  $('newProjectOwner').value=state.user.role==='admin'||owner==='shared'||owner===state.user.id?owner:state.user.id;
  $('newProjectName').value=draft?.name||'';$('newProjectDescription').value=draft?.description||'';
  $('projectError').textContent=draft?'Utkastet ditt er hentet frem. Du kan fortsette her.':'';
  $('projectDialog').showModal();$('newProjectName').focus();
}
function sessionExpired(){rememberDraft();saveProjectDraft();location.assign('/login?expired=1');}
async function post(path,data,retry=true){
  const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json','X-Portal-Token':csrf},body:JSON.stringify(data)});
  if(r.status===401){sessionExpired();throw Error('Økten er utløpt. Logg inn igjen.');}
  const result=await r.json();
  if(retry&&r.status===403&&result.error==='Last siden på nytt før du sender.'){await refresh();return post(path,data,false);}
  if(!r.ok)throw Error(result.error||'Noe gikk galt.');return result;
}
$('composer').onsubmit=async e=>{
 e.preventDefault();if(posting||uploading||!projectId||state?.active[projectId])return;
 const text=$('prompt').value.trim(),attached=imageDrafts.get(draftKey())||[];if(!text&&!attached.length)return;
 const sentProject=projectId,sentConversation=selected,key=draftKey(),original=$('prompt').value;
 const sentModel=state.canUseCodex?$('modelSelect').value:'';
 rememberDraft();posting=true;showError('');render();
 try{
   const r=await post('/api/messages',{projectId:sentProject,conversationId:sentConversation,text,...(sentModel?{model:sentModel}:{}),imageIds:attached.map(i=>i.id),saveAsAction:$('saveAsAction').checked});
   imageDrafts.delete(key);saveImageDrafts();
   if(drafts.get(key)===original)drafts.delete(key);
   lastConversation.set(sentProject,r.conversationId);
   if(sentModel)modelChoices.set(state.user.id+':'+sentProject+':'+r.conversationId,sentModel);
   if(projectId===sentProject&&selected===sentConversation){selected=r.conversationId;if($('prompt').value===original)$('prompt').value='';rememberDraft();}
 }catch(e){showError(e.message);}finally{posting=false;render();}
};
$('attachImage').onclick=()=>$('imageInput').click();
$('imageInput').onchange=()=>{const files=Array.from($('imageInput').files);$('imageInput').value='';addImages(files);};
$('composer').addEventListener('paste',event=>{const files=Array.from(event.clipboardData?.files||[]);if(files.length){event.preventDefault();addImages(files);}});
$('composer').addEventListener('dragover',event=>{if(Array.from(event.dataTransfer.types).includes('Files')){event.preventDefault();$('composer').classList.add('dragging');}});
$('composer').addEventListener('dragleave',event=>{if(!$('composer').contains(event.relatedTarget))$('composer').classList.remove('dragging');});
$('composer').addEventListener('drop',event=>{event.preventDefault();$('composer').classList.remove('dragging');addImages(event.dataTransfer.files);});
$('prompt').oninput=rememberDraft;
$('prompt').onkeydown=e=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)){e.preventDefault();$('composer').requestSubmit();}};
$('newChat').onclick=()=>{select(null);$('prompt').focus();};
$('stop').onclick=async()=>{try{await post('/api/stop',{projectId});}catch(e){showError(e.message);}};
$('voice').onclick=()=>{$('voiceHelp').hidden=!$('voiceHelp').hidden;$('prompt').focus();};
$('voiceDone').onclick=()=>{$('voiceHelp').hidden=true;$('prompt').focus();};
$('ownerFilter').onchange=()=>{rememberDraft();ownerFilter=$('ownerFilter').value;render();};
$('newProject').onclick=()=>openProjectForm();
$('projectForm').oninput=saveProjectDraft;
$('projectForm').onchange=saveProjectDraft;
$('cancelProject').onclick=()=>{clearProjectDraft();$('projectDialog').close();};
$('projectDialog').addEventListener('cancel',clearProjectDraft);
$('projectForm').onsubmit=async e=>{
 e.preventDefault();const button=$('createProject');button.disabled=true;$('projectError').textContent='';
 try{const {project}=await post('/api/projects',{name:$('newProjectName').value,owner:$('newProjectOwner').value,description:$('newProjectDescription').value});
   if(!state.projects.some(p=>p.id===project.id))state.projects.push(project);
   ownerFilter='all';$('ownerFilter').value='all';selectProject(project.id);clearProjectDraft();$('projectDialog').close();
 }catch(e){$('projectError').textContent=e.message;}finally{button.disabled=false;}
};
for(const b of document.querySelectorAll('[data-prompt]'))b.onclick=()=>{$('prompt').value=b.dataset.prompt;rememberDraft();$('prompt').focus();};
async function refresh(){const r=await fetch('/api/state');if(r.status===401){sessionExpired();throw Error();}if(!r.ok)throw Error();state=await r.json();csrf=state.csrf;render();}
async function init(){
 try{await refresh();try{for(const [key,value] of JSON.parse(sessionStorage.getItem('fjordly-images-'+state.user.id)||'[]'))imageDrafts.set(key,value);}catch{}restoreDraft();
   try{const draft=JSON.parse(sessionStorage.getItem('fjordly-project-draft-'+state.user.id)||'null');if(draft)openProjectForm(draft);}catch{}
   const events=new EventSource('/api/events');events.onmessage=e=>{state=JSON.parse(e.data);render();};
   events.onerror=()=>showError('Forbindelsen til den lokale portalen er brutt. Siden prøver å koble til igjen.');
   events.onopen=()=>{showError('');refresh().catch(()=>showError('Last siden på nytt for å fortsette.'));};
 }catch{showError('Kan ikke koble til portalen. Åpne tilgangslenken og last siden på nytt.');}
}
$('logout').onclick=async()=>{try{await post('/api/logout',{});location.assign('/login');}catch(e){showError(e.message);}};
$('accounts').onclick=async()=>{try{const r=await fetch('/api/accounts');const data=await r.json();if(!r.ok)throw Error(data.error);$('accountList').replaceChildren(...data.users.map(user=>{const row=el('div','account-row');row.append(el('strong','',user.name),el('p','',`Brukernavn: ${user.username||user.id}`));if(user.setupPath){const link=el('a','','Sett opp passord');link.href=user.setupPath;link.target='_blank';link.rel='noopener';row.append(link);}else row.append(el('p','','Passord er satt.'));return row;}));$('accountsDialog').showModal();}catch(e){showError(e.message);}};
$('closeAccounts').onclick=()=>$('accountsDialog').close();
let previewProject=null,previewPaused=false,previewTimer=null,previewController=null,previewVersion=null;
function setPreviewProject(project){
  if(previewProject===project?.id)return;
  previewProject=project?.id||null;previewVersion=null;
  clearTimeout(previewTimer);previewController?.abort();
  for(const id of ['livePreview','previewLarge']){$(id).hidden=true;$(id).removeAttribute('src');}
  $('previewTitle').textContent=project?.name||'Spillvisning';$('previewDialogTitle').textContent=project?.name||'Spillvisning';
  $('previewEmpty').hidden=false;$('previewEmpty').textContent='Henter spillvisning …';
  $('previewStatus').textContent='Kobler til spillvisningen …';$('previewLargeStatus').textContent='Henter spillvisning …';$('previewTime').textContent='';
  $('previewBadge').textContent='Kobler til';$('previewExpand').disabled=true;
  if(previewProject)pollPreview();
}
async function pollPreview(){
  clearTimeout(previewTimer);
  if(!previewProject||previewPaused||document.hidden)return;
  const id=previewProject;const controller=new AbortController();previewController=controller;
  const timeout=setTimeout(()=>controller.abort(),12000);
  try{
    const response=await fetch('/api/projects/'+encodeURIComponent(id)+'/preview',{signal:controller.signal});
    if(response.status===401){sessionExpired();return;}
    if(!response.ok)throw Error('Spillvisningen er ikke tilgjengelig.');
    const data=await response.json();if(id!==previewProject||controller!==previewController||previewPaused)return;
    const labels={live:'Fra Studio',loading:'Oppdaterer',stale:'Venter på Studio',saved:'Lagret bilde',unlinked:'Ikke koblet'};
    $('previewBadge').textContent=labels[data.state]||'Venter';$('previewBadge').dataset.state=data.state;
    $('previewStatus').textContent=data.message;
    const age=data.updatedAt?new Intl.DateTimeFormat('nb-NO',{dateStyle:'short',timeStyle:'medium'}).format(new Date(data.updatedAt)):'';
    const stamp=age?'Siste bilde: '+age+(data.mode==='Client'?' · Spilltest':data.mode==='Edit'?' · Redigering':''):'';
    $('previewTime').textContent=stamp;$('previewLargeStatus').textContent=data.message+(stamp?' · '+stamp:'');
    $('previewEmpty').hidden=data.hasImage;
    if(!data.hasImage){$('previewEmpty').textContent=data.message;for(const target of ['livePreview','previewLarge'])$(target).hidden=true;}
    $('previewExpand').disabled=!data.hasImage;
    if(data.hasImage&&previewVersion!==data.updatedAt){
      previewVersion=data.updatedAt;
      const url='/api/projects/'+encodeURIComponent(id)+'/preview/image?v='+encodeURIComponent(data.updatedAt||'saved');
      for(const target of ['livePreview','previewLarge']){$(target).src=url;$(target).alt='Spillvisning: '+$('previewTitle').textContent;$(target).hidden=false;}
    }
  }catch(error){if(id===previewProject&&controller===previewController&&!previewPaused){$('previewBadge').textContent='Frakoblet';$('previewStatus').textContent='Kan ikke hente nye bilder. Prøver igjen …';$('previewLargeStatus').textContent=$('previewStatus').textContent;}}
  finally{clearTimeout(timeout);if(id===previewProject&&controller===previewController&&!previewPaused&&!document.hidden)previewTimer=setTimeout(pollPreview,4000);}
}
$('livePreview').onerror=()=>{previewVersion=null;$('livePreview').hidden=true;$('previewEmpty').hidden=false;$('previewEmpty').textContent='Bildet kunne ikke lastes. Prøver igjen …';};
$('previewPause').onclick=()=>{
  previewPaused=!previewPaused;$('previewPause').textContent=previewPaused?'Fortsett oppdatering':'Pause oppdatering';
  if(previewPaused){clearTimeout(previewTimer);previewController?.abort();$('previewBadge').textContent='På pause';$('previewStatus').textContent='Automatisk oppdatering er satt på pause.';$('previewLargeStatus').textContent=$('previewStatus').textContent;}
  else pollPreview();
};
$('previewExpand').onclick=()=>$('previewDialog').showModal();$('previewClose').onclick=()=>$('previewDialog').close();
document.addEventListener('visibilitychange',()=>{clearTimeout(previewTimer);if(document.hidden)previewController?.abort();else pollPreview();});
init();

let versionProject=null,versionLoading=false;
function showVersions(data){
 $('versionsScope').textContent=data.scope==='game'?'Git-versjoner av kildekode, felles rammeverk og sist lagrede spillfil. Spillfilen kan være eldre enn kildekoden; lagring bygger ikke spillet på nytt.':'Dette prosjektet har foreløpig bare en prosjektbeskrivelse. Ingen spillfiler er koblet til.';
 $('versionList').replaceChildren(...data.versions.map(v=>{
  const row=el('article','version-row');row.append(el('strong','',v.label),el('p','',new Date(v.at).toLocaleString('nb-NO')+' · '+v.id.slice(0,8)));
  const link=el('a','','Last ned denne versjonen');link.href='/api/projects/'+versionProject+'/versions/'+v.id+'/download';row.append(link);return row;
 }));
 if(!data.versions.length)$('versionList').append(el('p','','Ingen lagrede versjoner ennå.'));
}
async function loadVersions(save=false){
 if(versionLoading)return;versionLoading=true;$('saveVersion').disabled=true;$('refreshVersions').disabled=true;
 $('versionStatus').textContent=save?'Lagrer prosjektfilene …':'Henter versjonshistorikk …';
 try{
  const path='/api/projects/'+versionProject+'/versions';let data;
  if(save)data=await post(path,{});else{const r=await fetch(path);if(r.status===401){sessionExpired();return;}data=await r.json();if(!r.ok)throw Error(data.error);}
  showVersions(data);$('versionStatus').textContent=save?(data.created?'Ny Git-versjon er lagret.':'Ingen filendringer. Siste versjon er allerede lagret.'):'';
 }catch(e){$('versionStatus').textContent=e.message;}
 finally{versionLoading=false;$('saveVersion').disabled=!!state.active[versionProject];$('refreshVersions').disabled=false;}
}
$('openVersions').onclick=()=>{versionProject=projectId;$('downloadHistory').href='/api/projects/'+versionProject+'/history';$('versionsTitle').textContent='Versjoner · '+state.projects.find(p=>p.id===versionProject).name;$('saveVersion').hidden=state.user.role!=='admin';$('versionList').replaceChildren();$('versionsDialog').showModal();loadVersions();};
$('saveVersion').onclick=()=>loadVersions(true);
$('refreshVersions').onclick=()=>loadVersions();
$('closeVersions').onclick=()=>$('versionsDialog').close();

const expandedActions=new Set(),actionPersonFilters=new Map();
function actionAvatar(id,name){
 const avatar=el('span','action-avatar',name?.slice(0,1).toUpperCase()||'?');
 avatar.dataset.person=['administrator','playera','playerb'].includes(id)?id:'other';
 avatar.title=name||'Ukjent avsender';avatar.setAttribute('aria-label',avatar.title);return avatar;
}
function renderActions(){
 const projectActions=(state.actions||[]).filter(a=>a.projectId===projectId)
  .sort((a,b)=>(Date.parse(b.createdAt)||0)-(Date.parse(a.createdAt)||0)||a.id.localeCompare(b.id));
 const people=new Map([['administrator','Administrator'],['playera','Spiller A'],['playerb','Spiller B']]);
 for(const a of projectActions)people.set(a.authorId||'unknown',a.author||'Ukjent avsender');
 const selectedPerson=actionPersonFilters.get(projectId)||'all';
 const actions=projectActions.filter(a=>selectedPerson==='all'||(a.authorId||'unknown')===selectedPerson);
 $('actionJump').textContent='Handlinger ('+projectActions.length+')';
 $('actionPersonFilter').replaceChildren(...[['all','Alle'],...people].map(([id,name])=>{
  const button=el('button','action-filter');button.type='button';button.setAttribute('aria-pressed',String(id===selectedPerson));
  if(id!=='all')button.append(actionAvatar(id,name));button.append(el('span','',name));
  button.onclick=()=>{actionPersonFilters.set(projectId,id);renderActions();};return button;
 }));
 $('actionList').replaceChildren(...actions.map(a=>{
  const work=a.workStatus||(['coded','received','meta-completed'].includes(a.status)?'done':'idle');
  const details=el('details','action-row work-'+work);details.open=expandedActions.has(a.id);
  details.ontoggle=()=>{if(details.open)expandedActions.add(a.id);else expandedActions.delete(a.id);};
  const summary=el('summary','action-summary');
  const doneLabel=a.kind==='meta'?'Gjennomført':'Kodet';
  const status={idle:a.kind==='meta'?'Mottatt · Ikke startet':'Ikke startet',working:'Jobber',done:doneLabel,failed:'Feil'}[work];
  const statusHelp={idle:'Hvit: Lagret, men ikke gjennomført. Kan vente i kø eller på mer informasjon.',working:'Gul: Kodearbeideren arbeider med bestillingen som omfatter denne ideen.',done:'Grønn: '+doneLabel+'. Gjennomføringen er knyttet til en lagret prosjektversjon.',failed:'Rød: '+(a.workError||'Arbeidet feilet. Se samtalen.')}[work];
  const dot=el('span','action-dot');
  const statusIcon=el('span','action-status-hit');statusIcon.title=statusHelp;statusIcon.setAttribute('role','img');statusIcon.setAttribute('aria-label',statusHelp);statusIcon.append(dot);
  const statusBadge=el('span','action-badge',status);statusBadge.title=statusHelp;
  const title=a.summary||a.text.replace(/\s+/g,' ').trim().slice(0,100);
  const titleNode=el('span','action-short',title);titleNode.title=title;
  summary.append(statusIcon,actionAvatar(a.authorId,a.author),titleNode);details.append(summary);
  const row=el('div','action-content');details.append(row);
  row.append(statusBadge,el('p','',a.summary?'Min forståelse: '+a.summary:'Foreløpig tekstutdrag – ikke oppsummert av AI ennå.'),el('strong','','Original idé'),el('p','action-text',a.text),el('small','',a.author+' · '+new Date(a.createdAt).toLocaleString('nb-NO')));
  if(a.kind==='meta'||a.kind==='command')row.append(el('small','',a.kind==='meta'?'Metatanke':'Arbeidskommando'));
  if(a.revision)row.append(el('small','',a.status==='received'?'Hentet av deg':'Ikke hentet av deg'));
  if(a.classification){const v=a.classification;row.append(el('small','',`${v.source==='codex'?'Codex-vurdering':'Lokal vurdering'}${v.model?' · '+v.model:''}${typeof v.confidence==='number'?' · '+Math.round(v.confidence*100)+' % egenvurdert sikkerhet':''}${v.status==='unavailable'?' · utilgjengelig':v.status==='queued'?' · venter':''}`));}
  if(a.kind==='pending')row.append(el('p','','Meldingen er uavklart eller venter på vurdering. Ingen kodestatus settes før typen er avklart.'));
  const source=el('button','','Se samtalen');source.onclick=()=>select(a.conversationId);row.append(source);
  if(a.kind==='action'&&a.revision){
   row.append(el('small','','Kodeversjon '+a.revision.slice(0,8)));
   const download=el('button','',a.status==='received'?'Hent igjen':'Hent koden');
   download.onclick=()=>downloadAction(a,download);row.append(download);
  }
  if(state.user.role==='admin'&&a.kind==='action'){
   const code=el('button','','Velg kodet versjon');code.onclick=async()=>{
    code.disabled=true;
    try{
     const r=await fetch('/api/projects/'+a.projectId+'/versions'),data=await r.json();if(!r.ok)throw Error(data.error);
     if(data.scope!=='game'||!data.versions.length)throw Error('Prosjektet må ha spillkode og en lagret versjon først.');
     const selectVersion=el('select');selectVersion.setAttribute('aria-label','Kodeversjon for handlingen');
     for(const v of data.versions){const option=el('option','',v.id.slice(0,8)+' · '+v.label);option.value=v.id;selectVersion.append(option);}
     const confirm=el('button','','Bekreft at ideen er kodet');confirm.onclick=async()=>{confirm.disabled=true;try{await post('/api/projects/'+a.projectId+'/actions/'+a.id+'/code',{revision:selectVersion.value});await refresh();}catch(e){$('actionStatus').textContent=e.message;confirm.disabled=false;}};
     code.replaceWith(selectVersion,confirm);
    }catch(e){$('actionStatus').textContent=e.message;code.disabled=false;}
   };row.append(code);
   if(a.revision){const reset=el('button','','Sett tilbake til idé');reset.onclick=async()=>{try{await post('/api/projects/'+a.projectId+'/actions/'+a.id+'/code',{revision:null});await refresh();}catch(e){$('actionStatus').textContent=e.message;}};row.append(reset);}
  }
  return details;
 }));
 if(!actions.length)$('actionList').append(el('p','',selectedPerson==='all'?'Ingen handlinger ennå. Send en idé med avkrysningen på.':'Ingen ideer fra denne personen i prosjektet ennå.'));
}
const buildDownloads=new Set();
async function downloadBuild(project,job){
 if(buildDownloads.has(job.id))return;
 buildDownloads.add(job.id);$('actionStatus').textContent='Henter spillbygget …';
 try{
  const path='/api/projects/'+project+'/builds/'+job.id;
  const r=await fetch(path+'/download',{method:'POST',headers:{'X-Portal-Token':csrf}});
  if(!r.ok){const error=await r.json();throw Error(error.error);}
  const receipt=r.headers.get('X-Download-Receipt'),revision=r.headers.get('X-Code-Version'),blob=await r.blob();
  const url=URL.createObjectURL(blob),link=el('a');link.href=url;link.download='fjordly-'+project+'-'+revision.slice(0,8)+'.rbxlx';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
  await post(path+'/received',{receipt});await refresh();$('actionStatus').textContent='Spillbygget er hentet til nettleseren. Åpne filen i Roblox Studio for å teste.';
 }catch(e){$('actionStatus').textContent=e.message;}finally{buildDownloads.delete(job.id);}
}
async function downloadAction(action,button){
 button.disabled=true;$('actionStatus').textContent='Henter kodeversjonen …';
 try{
  const path='/api/projects/'+action.projectId+'/actions/'+action.id;
  const r=await fetch(path+'/download',{method:'POST',headers:{'Content-Type':'application/json','X-Portal-Token':csrf},body:'{}'});
  if(!r.ok){const error=await r.json();throw Error(error.error);}
  const receipt=r.headers.get('X-Download-Receipt'),revision=r.headers.get('X-Code-Version'),blob=await r.blob();
  const url=URL.createObjectURL(blob),link=el('a');link.href=url;link.download='fjordly-'+action.projectId+'-'+revision.slice(0,8)+'.zip';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
  await post(path+'/received',{receipt});$('actionStatus').textContent='Koden er hentet til nettleseren. Pakk ut kopien før du bruker den.';await refresh();
 }catch(e){$('actionStatus').textContent=e.message;}finally{button.disabled=false;}
}

$('actionJump').onclick=()=>{$('actionsTitle').scrollIntoView({block:'start'});$('actionsTitle').focus({preventScroll:true});};
