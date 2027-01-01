// Local processing is opt-in from the authenticated host account. No uploads,
// no silent server fallback, and no cloud GPU requests from this route.
const localCapsCache=new WeakMap();
let activeLocalOutput=null,pendingLocalSettlement=null,localFinalizing=false;
const localEnabled=()=>!auditMode&&!tiktokMaintenanceActive()&&customer?.localProcessing===true;
const localCaps=()=>file&&localCapsCache.get(file)?.caps;
function localAvailable(){
 if(!localEnabled())return true;
 const c=localCaps();return !!(c?.original&&(method==='jerung'?(codecMode==='original'||c.optimized):method==='hdr'?c.hdr:method==='resolution'&&c.resolutions.includes(target)));
}
function inspectLocal(){
 if(!localEnabled()||!file||sample||localCapsCache.has(file))return;
 const current=file,entry={caps:null};localCapsCache.set(current,entry);
 let worker,timer;
 const finish=caps=>{clearTimeout(timer);worker?.terminate();entry.caps=caps;if(file===current&&!auditBusy())updateUpload()};
 try{worker=new Worker('/client-engine/worker.mjs',{type:'module'});worker.onmessage=e=>{if(e.data.type==='capabilities')finish(e.data.capabilities)};worker.onerror=()=>finish({original:false,optimized:false,hdr:false,resolutions:[]});timer=setTimeout(()=>finish({original:false,optimized:false,hdr:false,resolutions:[]}),45000);worker.postMessage({type:'inspect',file:current})}catch{finish({original:false,optimized:false,hdr:false,resolutions:[]})}
}
function localControls(){
 if(tiktokMaintenanceActive())return;
 const hint=document.querySelector('.method-grid + .method-hint');
 if(hint)hint.outerHTML=methodHint();
 if(!localEnabled()){
  for(const el of document.querySelectorAll('.method-choice'))if(el.querySelector('.local-lock')){el.querySelector('.local-lock').remove();el.disabled=auditBusy()}
  return;
 }
 inspectLocal();const caps=localCaps(),hasFile=!!file,busy=auditBusy();
 const msg=tr('🔒 Not supported on this device','🔒 Tidak disokong pada peranti ini');
 const validResolutions=(caps?.resolutions||[]).filter(v=>packageId()!=='trial'||['720p','1080p'].includes(v));
 const allowed={jerung:!hasFile||!!caps?.original,hdr:!!caps?.hdr,resolution:validResolutions.length>0};
 if(!busy&&(!allowed[method]||codecMode==='optimized'&&!caps?.optimized)){method='jerung';codecMode='original';}
 if(!busy&&method==='resolution'&&!validResolutions.includes(target))target=validResolutions[0];
 if(!busy&&method!=='jerung')codecMode='original';
 const choices=document.querySelectorAll('.method-choice');
 for(const el of choices){const value=el.dataset.action.split(':')[1];el.disabled=busy||!allowed[value];el.classList.toggle('active',method===value);el.setAttribute('aria-pressed',String(method===value));el.querySelector('.local-lock')?.remove();if(!allowed[value]&&(!hasFile||caps)){const label=document.createElement('small');label.className='local-lock';label.textContent=msg;el.append(label)}}
 const select=$('target');
 if(select){for(const o of select.options)o.disabled=(packageId()==='trial'&&['1440p','2160p'].includes(o.value))||!caps?.resolutions.includes(o.value);
 if(method==='resolution')select.value=target;select.disabled=busy||!allowed.resolution}
 const resolution=$('resolution');if(resolution)resolution.hidden=method!=='resolution';
 const panel=$('codecModePanel');if(panel){panel.hidden=method!=='jerung';const radio=panel.querySelector('[value="optimized"]');radio.disabled=busy||!caps?.optimized;for(const input of panel.querySelectorAll('input'))input.checked=input.value===codecMode;
 if(caps&&!caps.optimized)$('codecModeStatus').textContent=msg;
 if(caps&&!caps.original)$('codecModeStatus').textContent=msg;
 }
 const start=document.querySelector('[data-action="startJob"]');if(start&&!busy&&jobStage==='idle')start.disabled=!canStart();
}
function cleanLocalOutput(){if(!activeLocalOutput)return;const {worker,url,id}=activeLocalOutput;activeLocalOutput=null;URL.revokeObjectURL(url);worker.terminate();removeLocalFiles(id)}
async function removeLocalFiles(id){try{const root=await navigator.storage.getDirectory();for(const suffix of ['','-encoded','-video','-audio'])for(let i=0;i<4;i++){try{await root.removeEntry('jerung-'+id+suffix+'.mp4');break}catch(e){if(e.name==='NotFoundError')break;await new Promise(r=>setTimeout(r,250))}}}catch{}}
async function localFetch(path,options,ms){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),ms);try{return await fetch(path,{...options,signal:controller.signal})}finally{clearTimeout(timer)}}
// Recover an ambiguous authorization using the SAME UUID. Do not issue a
// second reservation or re-encode. A final network outage releases by lease.
async function requestLocalPermit(body){
 for(let attempt=0;attempt<2;attempt++){
  let response;
  try{response=await localFetch('/api/hd/local-authorize',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify(body)},12000)}catch{}
  if(response?.ok){
   try{const permit=await response.json();if(typeof permit?.token==='string'&&permit.token&&Number.isFinite(permit.expiresAt)&&permit.expiresAt>Date.now())return permit}catch{}
  }else if(response&&response.status<500)throw Error('Local job authorization refused');
  if(attempt===0)await new Promise(r=>setTimeout(r,250));
 }
 throw Error('Local job authorization unavailable');
}
function startLocalJob(){
 const current=file,id=crypto.randomUUID(),selection={method,target,codecMode:method==='jerung'?codecMode:'original'};let worker=null,cancelled=false,permit=null,settling=false,terminal=null;
 async function settle(outcome){
  if(!permit)return false;
  if(terminal&&terminal!==outcome)return false;
  terminal=outcome;
  for(let attempt=0;attempt<3;attempt++){
   try{
    const r=await localFetch('/api/hd/local-settle',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',keepalive:true,body:JSON.stringify({id,token:permit.token,outcome})},8000);
    if(r.ok){const data=await r.json();return data.state===outcome}
    if(r.status<500)return false;
   }catch{}
   if(attempt<2)await new Promise(r=>setTimeout(r,250*(attempt+1)));
  }return null;
 }
 const release=()=>{if(permit&&!settling)void settle('cancelled')};
 const cleanup=()=>{worker?.terminate();removeLocalFiles(id);window.removeEventListener('pagehide',release)};
 const job={abort(){cancelled=true;pendingLocalSettlement=null;localFinalizing=false;cleanup();release()}};
 jobRequest=job;jobStage='process';jobProgress=null;revealed=true;jobView();
 window.addEventListener('pagehide',release,{once:true});
 async function finish(output){
  if(jobRequest!==job||cancelled||settling)return;settling=true;localFinalizing=!!output;
  pendingLocalSettlement=null;if(output){jobStage='process';jobView()}
  const committed=await settle(output?'success':'failed');
  settling=false;localFinalizing=false;
  if(jobRequest!==job||cancelled){cleanup();return}
  if(output&&committed===null){
   // The request may have committed. Keep the validated output and retry
   // the SAME terminal operation/UUID without re-encoding or new quota.
   pendingLocalSettlement=()=>finish(output);jobStage='error';jobView();return;
  }
  jobRequest=null;clearTimeout(jobTimer);window.removeEventListener('pagehide',release);
  if(output&&committed){downloadURL=URL.createObjectURL(output);activeLocalOutput={worker,url:downloadURL,id};jobStage='done'}else{cleanup();jobStage='error'}
  jobView();connectHD()
 }
 (async()=>{try{
  // Do not abort authorization mid-transaction: if user cancels while
  // request is in flight, release the returned permit immediately.
  permit=await requestLocalPermit({id,size:current.size,...selection,format:current.name.split('.').pop().toLowerCase()});
  if(cancelled){release();return}
  worker=new Worker('/client-engine/worker.mjs',{type:'module'});
  worker.onmessage=({data})=>{if(jobRequest!==job)return;if(data.type==='progress'){jobProgress=data.percent;jobView()}else if(data.type==='done')void finish(data.output);else if(data.type==='error')void finish()};
  worker.onerror=()=>void finish();worker.postMessage({type:'process',id,permit:permit.token,file:current,...selection});
 }catch{if(cancelled){release();return}void finish()}})();
}
