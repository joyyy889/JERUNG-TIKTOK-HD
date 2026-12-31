let jobStage='idle', jobProgress=null, jobTimer, jobRequest, downloadURL;
let jobFail=false, sample=false, revealed=false;
const packageId = () => auditMode ? auditPackage : customer?.usage?.plan || 'trial';
const packageLimit = () => packageId()==='lifetime' ? '1 GB' : limits[packageId()]+' MB';
const auditBusy = () => jobStage==='upload' || jobStage==='process';
function canStart() {
  if (!localAvailable()) return false;
  if (!file || !validSize(file.size,packageId()) || auditBusy()) return false;
  if(method==='jerung'&&codecMode==='optimized'&&!auditMode&&customer?.codecOptimization!==true)return false;
  if (auditMode) return auditAccount && (auditPackage!=='trial'||auditUsed<3);
  const u = customer?.usage;
  return customer?.processing && u && (u.plan!=='trial'||u.remaining>0) &&
    (u.plan!=='monthly'||u.expiresAt>Date.now()+clockOffset);
}
function updateUpload() {
  if (!$('uploadPanel')) return;
  $('uploadLimit').textContent = packageLimit();
  const trial = packageId()==='trial';
  for (const option of $('target').options) {
    option.disabled = trial && ['1440p','2160p'].includes(option.value);
  }
  if (trial && ['1440p','2160p'].includes(target)) $('target').value = target = '1080p';
  $('resolution').querySelector('small').textContent = trial ?
    tr('Trial limit: 1080p. Upgrade required for 2K/4K.','Had Trial: 1080p. Naik taraf untuk 2K/4K.') :
    tr('All resolutions available.','Semua resolusi tersedia.');
  if (!auditMode) $('uploadNote').textContent = customer?.processing && customer?.usage ? '' : customer?.email || customer?.login===null ? tr('Processing is currently unavailable.','Pemprosesan tidak tersedia buat masa ini.') : tr('Sign in to check processing availability.','Log masuk untuk semak ketersediaan pemprosesan.');
  if (!auditBusy() && jobStage==='idle') document.querySelector('[data-action="startJob"]').disabled=!canStart();
  updateUpgradeHint();
  updateCodecControls();
  localControls();
}
function workflow() { return '<section id="jobPanel" hidden aria-live="polite"></section>'; }

function jobView() {
  const panel = $('jobPanel');
  if (!panel) return;
  const busy = auditBusy();
  const start = document.querySelector('[data-action="startJob"]');
  for (const el of document.querySelectorAll('.method-choice,#target,#videoFile,#changeVideo'))
    el.disabled = busy || (el.dataset.action==='remove' && !file);
  updateCodecControls();
  localControls();
  $('uploadPanel').hidden = jobStage==='error' || (busy && revealed);
  panel.hidden = !($('uploadPanel').hidden);
  if (jobStage==='done') {
    panel.replaceChildren(); // Retire stale failure/progress controls after a successful retry.
    const guide = $('postGuideDetails'); if (guide) guide.open = true;
    start.removeAttribute('aria-busy');
    start.hidden = true;
    $('jobOutput')?.remove();
    const link = auditMode ? btn(tr('Download Video','Muat Turun Video'),'demoDownload','primary wide') :
      `<a class="btn primary wide" download="JERUNG_HD.mp4" href="${esc(downloadURL)}">${tr('Download Video','Muat Turun Video')}</a>`;
    start.insertAdjacentHTML('afterend',`<div id="jobOutput">${link}<small id="jobNotice" role="status"></small>
      ${btn(tr('Process Another Video','Proses Video Lain'),'resetJob','wide')}</div>`);
    return;
  }
  if (jobStage==='error') {
    if(pendingLocalSettlement){
      panel.innerHTML=`<h2>${tr('Usage confirmation pending','Pengesahan penggunaan belum selesai')}</h2><p>${tr('Video validated. Retry confirmation without processing again.','Video sudah disahkan. Cuba pengesahan semula tanpa memproses lagi.')}</p>
      ${btn(tr('Retry confirmation','Cuba pengesahan semula'),'retryJob','primary wide')}
      ${btn(tr('Discard output (usage may already be recorded)','Buang output (penggunaan mungkin sudah direkod)'),'resetJob','wide')}`;
      return;
    }
    panel.innerHTML = `<h2>${tr('Processing Failed','Pemprosesan Gagal')}</h2>
      ${btn(tr('Try Again','Cuba Semula'),'retryJob','primary wide')}
      ${btn(tr('Choose Another Video','Pilih Video Lain'),'resetJob','wide')}`;
    return;
  }
  if (!busy) { panel.replaceChildren(); return; }
  start.disabled = true;
  start.setAttribute('aria-busy','true');
  start.innerHTML = `<span class="job-spinner" role="status" aria-label="${tr('Processing','Memproses')}"></span>`;
  if (!revealed) return;
  if(localFinalizing){panel.innerHTML=`<h2>${tr('Confirming usage','Mengesahkan penggunaan')}</h2><span class="job-spinner"></span>`;return;}
  const label = jobStage==='upload' ? tr('Uploading Video','Memuat Naik Video') : tr('Processing Video','Memproses Video');
  panel.innerHTML = `<h2>${label}</h2>
    ${jobProgress==null ? '<span class="job-spinner"></span>' : `<strong>${jobProgress}%</strong><progress max="100" value="${jobProgress}"></progress>`}
    ${btn(tr('Cancel','Batal'),'cancelJob','wide')}`;
}
function stopJob() {
  clearTimeout(jobTimer);
  const current = jobRequest;
  jobRequest = null;
  current?.abort();
  revealed=false;
  cleanLocalOutput();
  downloadURL=null;
}
function resetJob(clear=false) {
  stopJob();
  jobStage='idle';
  if (clear) {
    if (url) URL.revokeObjectURL(url);
    url=file=meta=null;mediaInfo=null;codecMode='original';
    sample=false;
    uploadError='';
  }
  render();
}
function startJob() {
  if(pendingLocalSettlement){void pendingLocalSettlement();return;}
  refreshTrial();
  if (!canStart() || !['idle','error'].includes(jobStage)) return;
  stopJob();
  $('preview')?.pause();
  jobStage='upload';
  jobProgress=null;
  if (auditMode) {
    jobStage=jobFail?'error':'done';
    if (!jobFail) {
      auditSuccess++;
      if (auditPackage==='trial') {
        if (!auditFirst) auditFirst=Date.now();
        auditUsed++;
      }
    }
    refreshAuditPanels();
    jobView();
    return;
  }
  if(localEnabled()){startLocalJob();return;}
  const xhr = jobRequest = new XMLHttpRequest();
  const params = new URLSearchParams({method,target,format:file.name.split('.').pop().toLowerCase()});
  if(method==='jerung')params.set('codecMode',codecMode);
  xhr.open('POST','/api/hd/process?'+params);
  xhr.setRequestHeader('Content-Type','application/octet-stream');
  function progress(stage,value) {
    if (jobRequest!==xhr) return;
    jobStage=stage;
    jobProgress=value;
    if (revealed) jobView();
  }
  jobView();
  jobTimer=setTimeout(()=>{
    if (jobRequest!==xhr) return;
    revealed=true;
    jobView();
    $('jobPanel').scrollIntoView({block:'nearest'});
  },3000);
  xhr.upload.onprogress = e=>progress('upload',e.lengthComputable?Math.floor(e.loaded/e.total*100):null);
  xhr.upload.onload = ()=>progress('process',null);
  let cursor=0;
  function finish(download) {
    if (jobRequest!==xhr) return;
    clearTimeout(jobTimer);
    jobRequest=null;
    downloadURL=download;
    jobStage=download?'done':'error';
    jobView();
    if (download) {
      if (revealed) $('jobOutput').scrollIntoView({block:'nearest'});
      connectHD();
    }
  }
  function consume() {
    const text=xhr.responseText;
    let end;
    while ((end=text.indexOf('\n',cursor))!==-1) {
      const line=text.slice(cursor,end);
      cursor=end+1;
      if (!line.trim()) continue;
      try {
        const event=JSON.parse(line);
        if (event.error) return finish();
        if (event.download) {
          const output=new URL(event.download,location.origin);
          if (output.origin!==location.origin || !event.download.startsWith('/')) return finish();
          return finish(output.href);
        }
        if (Number.isFinite(event.percent)) progress('process',Math.round(event.percent));
      } catch { return finish(); }
    }
  }
  xhr.onprogress=consume;
  xhr.onload=()=>{ if (xhr.status===200) consume(); finish(); };
  xhr.onerror=xhr.ontimeout=()=>finish();
  xhr.send(file);
}
