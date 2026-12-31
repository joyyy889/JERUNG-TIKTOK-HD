// Local processing is opt-in from the authenticated host account. No uploads,
// no silent server fallback, and no cloud GPU requests from this route.
const localCapsCache=new WeakMap();
let activeLocalOutput=null;
const localEnabled=()=>!auditMode&&customer?.localProcessing===true;
const localCaps=()=>file&&localCapsCache.get(file)?.caps;
function localAvailable(){
 if(!localEnabled())return true;
 const c=localCaps();return !!(c?.original&&(method==='jerung'?(codecMode==='original'||c.optimized):method==='resolution'&&c.resolutions.includes(target)));
}
function inspectLocal(){
 if(!localEnabled()||!file||sample||localCapsCache.has(file))return;
 const current=file,entry={caps:null};localCapsCache.set(current,entry);
 let worker,timer;
 const finish=caps=>{clearTimeout(timer);worker?.terminate();entry.caps=caps;if(file===current&&!auditBusy())updateUpload()};
 try{worker=new Worker('/client-engine/worker.mjs',{type:'module'});worker.onmessage=e=>{if(e.data.type==='capabilities')finish(e.data.capabilities)};worker.onerror=()=>finish({original:false,optimized:false,hdr:false,resolutions:[]});timer=setTimeout(()=>finish({original:false,optimized:false,hdr:false,resolutions:[]}),20000);worker.postMessage({type:'inspect',file:current})}catch{finish({original:false,optimized:false,hdr:false,resolutions:[]})}
}
function localControls(){
 if(!localEnabled())return;
 inspectLocal();const caps=localCaps(),hasFile=!!file,busy=auditBusy();
 const msg=tr('🔒 Not supported on this device','🔒 Tidak disokong pada peranti ini');
 const allowed={jerung:!hasFile||!!caps?.original,hdr:false,resolution:!!caps?.resolutions.length};
 if(!busy&&(!allowed[method]||codecMode==='optimized'&&!caps?.optimized)){method='jerung';codecMode='original';}
 const choices=document.querySelectorAll('.method-choice');
 for(const el of choices){const value=el.dataset.action.split(':')[1];el.disabled=busy||!allowed[value];el.classList.toggle('active',method===value);el.setAttribute('aria-pressed',String(method===value));el.querySelector('.local-lock')?.remove();if(!allowed[value]&&(!hasFile||caps)){const label=document.createElement('small');label.className='local-lock';label.textContent=msg;el.append(label)}}
 const select=$('target');
 if(select){for(const o of select.options)o.disabled=(packageId()==='trial'&&['1440p','2160p'].includes(o.value))||!caps?.resolutions.includes(o.value);
 if(method==='resolution'&&(select.selectedOptions[0]?.disabled)){const o=[...select.options].find(x=>!x.disabled);if(o)select.value=target=o.value;else method='jerung'}select.disabled=busy||!allowed.resolution}
 const resolution=$('resolution');if(resolution)resolution.hidden=method!=='resolution';
 const panel=$('codecModePanel');if(panel){panel.hidden=method!=='jerung';const radio=panel.querySelector('[value="optimized"]');radio.disabled=busy||!caps?.optimized;for(const input of panel.querySelectorAll('input'))input.checked=input.value===codecMode;
 if(caps&&!caps.optimized)$('codecModeStatus').textContent=msg;
 if(caps&&!caps.original)$('codecModeStatus').textContent=msg;
 }
 const start=document.querySelector('[data-action="startJob"]');if(start&&!busy&&jobStage==='idle')start.disabled=!canStart();
}
function cleanLocalOutput(){if(!activeLocalOutput)return;const {worker,url,id}=activeLocalOutput;activeLocalOutput=null;URL.revokeObjectURL(url);worker.terminate();removeLocalFiles(id)}
async function removeLocalFiles(id){try{const root=await navigator.storage.getDirectory();for(const suffix of ['','-encoded'])for(let i=0;i<4;i++){try{await root.removeEntry('jerung-'+id+suffix+'.mp4');break}catch(e){if(e.name==='NotFoundError')break;await new Promise(r=>setTimeout(r,250))}}}catch{}}
function startLocalJob(){
 const current=file,id=crypto.randomUUID(),controller=new AbortController();let worker=null,cancelled=false;
 const job={abort(){cancelled=true;controller.abort();if(worker){worker.terminate();removeLocalFiles(id)}}};
 jobRequest=job;jobStage='process';jobProgress=null;revealed=true;jobView();
 function finish(output){if(jobRequest!==job||cancelled)return;jobRequest=null;clearTimeout(jobTimer);
 if(output){downloadURL=URL.createObjectURL(output);activeLocalOutput={worker,url:downloadURL,id};jobStage='done'}else{worker?.terminate();removeLocalFiles(id);jobStage='error'}
 jobView();connectHD()}
 (async()=>{try{
  const response=await fetch('/api/hd/local-authorize',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',signal:controller.signal,body:JSON.stringify({id,size:current.size,method,target,codecMode,format:current.name.split('.').pop().toLowerCase()})});
  if(!response.ok)throw Error('Local job authorization failed');
  const permit=await response.json();if(!permit.token||permit.expiresAt<=Date.now()||cancelled)throw Error('Invalid authorization');
  worker=new Worker('/client-engine/worker.mjs',{type:'module'});
  worker.onmessage=({data})=>{if(jobRequest!==job)return;if(data.type==='progress'){jobProgress=data.percent;jobView()}else if(data.type==='done')finish(data.output);else if(data.type==='error')finish()};
  worker.onerror=()=>finish();worker.postMessage({type:'process',id,permit:permit.token,file:current,method,target,codecMode});
 }catch{finish()}})();
}
