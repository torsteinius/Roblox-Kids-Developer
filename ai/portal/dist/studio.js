const $=id=>document.getElementById(id),canvas=$('studioCanvas'),ctx=canvas.getContext('2d');
let csrf,project,lease=null,connected=false,controllable=false,generation=0,pumping=false,events=[],timer,frameTimer;
const message=text=>$('studioStatus').textContent=text;
const endpoint=action=>`/api/projects/${encodeURIComponent(project)}/studio/${action}`;
async function post(action,data={},keepalive=false){
  const res=await fetch(endpoint(action),{method:'POST',headers:{'Content-Type':'application/json','X-Portal-Token':csrf},body:JSON.stringify(data),keepalive,signal:keepalive?undefined:AbortSignal.timeout(10000)});
  const result=await res.json();if(!res.ok)throw Error(result.error||'Tilkoblingen feilet.');return result;
}
async function status(){
  $('openStudio').disabled=true;
  try{const res=await fetch(endpoint('status'),{signal:AbortSignal.timeout(10000)});const s=await res.json();if(!res.ok)throw Error(s.error);
    message(s.message);$('openStudio').disabled=!s.ready||s.busy;$('emptyTitle').textContent=s.ready?'Studio er klart':'Studio trenger oppsett';$('emptyText').textContent=s.message;$('setupInfo').open=!s.configured;
  }catch(error){message(error.message);}
}
function queue(e){if(!connected||!controllable)return;if(events.length>=30){events=[{type:'release'}];return;}if(e.type==='pointer'&&e.action==='move'&&events.at(-1)?.action==='move')events[events.length-1]=e;else events.push(e);}
async function pump(){
  if(pumping||!events.length||!lease)return;pumping=true;const batch=events.splice(0),current=lease;
  try{await post('input',{lease:current,events:batch});}catch(error){if(lease===current){events=[];controllable=false;message(error.message);try{await post('input',{lease:current,events:[{type:'release'}]});}catch{void close();}}}finally{pumping=false;}
}
async function frame(g){
  if(!connected||g!==generation)return;
  try{
    const res=await fetch(endpoint('frame'),{headers:{'X-Studio-Lease':lease},signal:AbortSignal.timeout(10000)});
    if(!res.ok){const data=await res.json();throw Error(data.error);}
    const bitmap=await createImageBitmap(await res.blob());
    if(g!==generation||!connected){bitmap.close();return;}
    if(canvas.width!==bitmap.width||canvas.height!==bitmap.height){canvas.width=bitmap.width;canvas.height=bitmap.height;}
    ctx.drawImage(bitmap,0,0);bitmap.close();canvas.hidden=false;$('empty').hidden=true;
    controllable=res.headers.get('X-Studio-Control')==='true';
    message(controllable?'Tilkoblet · klikk i bildet for å styre Studio.':'Visning tilkoblet · Studio må være aktivt på Mac Studio for å ta imot kontroll.');
  }catch(error){if(g===generation){controllable=false;message(error.message);}}
  if(connected&&g===generation)frameTimer=setTimeout(()=>frame(g),100);
}
async function close(){
  if(!lease)return;
  const old=lease;connected=false;controllable=false;generation++;clearTimeout(frameTimer);clearInterval(timer);events=[];
  $('closeStudio').disabled=true;
  try{await post('close',{lease:old},true);}catch(error){message(error.message);}finally{lease=null;canvas.hidden=true;ctx.clearRect(0,0,canvas.width,canvas.height);$('empty').hidden=false;$('studioProject').disabled=false;$('fullStudio').disabled=true;await status();}
}
$('openStudio').onclick=async()=>{
  $('openStudio').disabled=true;$('studioProject').disabled=true;message('Kobler til Studio …');
  try{const result=await post('open');lease=result.lease;connected=true;$('closeStudio').disabled=false;$('fullStudio').disabled=false;$('setupInfo').open=false;timer=setInterval(pump,35);frame(++generation);}
  catch(error){message(error.message);$('openStudio').disabled=false;$('studioProject').disabled=false;}
};
$('closeStudio').onclick=close;$('fullStudio').onclick=()=>{$('screen').requestFullscreen().catch(()=>message('Fullskjerm støttes ikke her.'));};
$('studioProject').onchange=async()=>{if(lease)await close();project=$('studioProject').value;await status();};
function point(e){const r=canvas.getBoundingClientRect();return {x:Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))};}
for(const [name,action] of [['pointerdown','down'],['pointerup','up'],['pointermove','move']])canvas.addEventListener(name,e=>{
  if(![0,2,-1].includes(e.button))return;if(action==='down'){canvas.focus();canvas.setPointerCapture(e.pointerId);}queue({type:'pointer',action,button:e.button===2||e.buttons===2?2:0,...point(e)});e.preventDefault();
});
canvas.oncontextmenu=e=>e.preventDefault();canvas.onpointercancel=()=>queue({type:'release'});
canvas.addEventListener('wheel',e=>{queue({type:'wheel',delta:Math.round(Math.max(-100,Math.min(100,-e.deltaY)))});e.preventDefault();},{passive:false});
for(const name of ['keydown','keyup'])canvas.addEventListener(name,e=>{
  if(e.metaKey||e.ctrlKey)return;
  if(/^(Key[A-Z]|Digit[0-9]|Space|Enter|Escape|Backspace|Tab|Arrow(Up|Down|Left|Right)|Shift(Left|Right)|Alt(Left|Right))$/.test(e.code)){
    if(!e.repeat)queue({type:'key',code:e.code,down:name==='keydown'});e.preventDefault();
  }
});
canvas.onblur=()=>{queue({type:'release'});void pump();};
window.addEventListener('blur',()=>{queue({type:'release'});void pump();});
document.addEventListener('visibilitychange',()=>{if(document.hidden)void close();});
window.addEventListener('pagehide',()=>{if(lease)void post('close',{lease},true).catch(()=>{});});
(async()=>{
  try{const res=await fetch('/api/state');if(res.status===401){location.href='/login';return;}const s=await res.json();if(s.user?.role!=='admin')throw Error('Testen er foreløpig bare åpen for Administrator.');csrf=s.csrf;
    const requested=new URLSearchParams(location.search).get('project');
    for(const p of s.projects){const option=document.createElement('option');option.value=p.id;option.textContent=p.name;$('studioProject').append(option);}
    project=s.projects.find(p=>p.id===requested)?.id||s.projects[0]?.id;if(!project)throw Error('Opprett et prosjekt først.');$('studioProject').value=project;$('studioProject').disabled=false;await status();
  }catch(error){message(error.message);}
})();
