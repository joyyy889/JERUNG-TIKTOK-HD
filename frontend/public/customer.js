const referral = new URLSearchParams(location.search).get('ref');
const refQuery = referral === null ? '' : '?ref='+encodeURIComponent(referral);
let customer, clockOffset = 0, monitorTimer, accountTimer, submitting = false;
let closeWsMonitor = () => {}, monitorGeneration=0;
function whyHD(service) {
 const w=service==='ws';
 const icons=['<rect x="5" y="5" width="14" height="14" rx="3"/><path d="M9 12h6M12 9v6M2 7V2h5m10 0h5v5M2 17v5h5m10 0h5v-5"/>','<path d="M12 2 3 6v6c0 5 5 9 9 10 4-1 9-5 9-10V6zM8 12l3 3 5-6"/>',w?'<path d="M3 19c0-8 4-11 11-11V3l8 8-8 8v-5c-5 0-8 2-11 5z"/>':'<circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M19 5l-2 2"/>'];
 const items=w?[
 [tr('Preserve original details','Kekalkan detail asal'),tr('Avoid unnecessary re-encoding when compatible.','Elakkan pengekodan semula yang tidak perlu untuk fail serasi.')],
 [tr('Status-ready video','Video sedia untuk Status'),tr('Optimized for WhatsApp Status compatibility.','Dioptimumkan untuk keserasian WhatsApp Status.')],
 [tr('Send. Forward. Done.','Hantar. Forward. Siap.'),tr('Forward directly to Status without saving back to Gallery.','Forward terus ke Status tanpa simpan semula ke galeri.')]
 ]:[
 [tr('Preserve original resolution','Kekalkan resolusi asal'),tr('Retain more of the original fine details.','Kekalkan lebih banyak detail asal video.')],
 [tr('Avoid extra compression','Elakkan compression tambahan'),tr('Stream copy compatible videos without unnecessary re-encoding.','Stream copy video serasi tanpa pengekodan semula yang tidak perlu.')],
 [tr('Intelligent HDR processing','Pemprosesan HDR pintar'),tr('Handle supported HDR videos according to the selected method.','Urus video HDR yang disokong mengikut kaedah pilihan.')]
 ];
 return `<section class="why-hd why-editorial"><h2>${w?tr('WHY JERUNG WS HD?','KENAPA JERUNG WS HD?'):tr('WHY JERUNG TIKTOK HD?','KENAPA JERUNG TIKTOK HD?')}</h2>
 <h3>${w?tr('Clear in Gallery.','Jelas dalam galeri.'):tr('Shot in 4K.','Dah rakam 4K.')}<span>${w?tr('Blurry on Status?','Pecah di Status?'):tr('Still blurry?','Masih pecah?')}</span></h3>
 <p class="why-reason">${w?tr('WhatsApp can compress videos uploaded directly from Gallery, reducing bitrate, clarity and fine details.','WhatsApp boleh compress video yang di-upload terus dari galeri, mengurangkan bitrate, ketajaman dan detail asal.'):tr('TikTok re-encodes uploaded videos for playback. This can reduce sharpness, fine details and overall visual quality.','TikTok mengekod semula video untuk playback. Proses ini boleh mengurangkan ketajaman, detail dan kualiti visual.')}</p>
 <h4>${tr('How JERUNG HD helps','Bagaimana JERUNG HD membantu')}</h4>
 <ul class="why-features">${items.map(([title,desc],i)=>`<li><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${icons[i]}</svg><div><b>${title}</b><p>${desc}</p></div></li>`).join('')}</ul>
 <small>${tr('For compatible files. Platforms may still compress uploads.','Untuk video yang serasi. Platform masih boleh memampatkan video.')}</small></section>`;
}
function liveMonitor(data) {
  const state = s => s === 'online' ? tr('Online','Dalam talian') : s === 'offline' ? tr('Offline','Luar talian') : tr('Unavailable','Tidak tersedia');
  const status = !data || data.online == null ? state('unavailable') : state(data.online ? 'online' : 'offline');
  const botStatus = page==='ws' && data?.bots
    ? 'Lifetime: '+state(data.bots.lifetime)+' · Trial: '+state(data.bots.trial)
    : (page==='ws'?'Lifetime · Trial · ':'')+status;
  const indicator = data?.online === true ? 'online'
    : data?.bots && Object.values(data.bots).includes('online') ? 'partial'
    : data?.online === false ? 'offline' : 'unavailable';
  const partialDay=page==='ws' && data?.today != null && data.todayComplete===false;
  const labels = data?.scope==='local' ? [tr('Active local sessions','Sesi tempatan aktif'),tr('Completed today (local)','Selesai hari ini (tempatan)'),tr('Total completed (local)','Jumlah selesai (tempatan)')] : [tr('Processing now','Sedang diproses'),partialDay?tr('Recorded today (partial)','Direkod hari ini (separa)'):tr('Processed today','Diproses hari ini'),tr('Total processed','Jumlah diproses')];
  return `<section id="liveMonitor">
    <div class="row"><h2>${page==='ws'?tr('Bot status','Status Bot'):tr('Engine status','Status Enjin')}${page==='ws'?`<span class="ws-monitor-indicator is-${indicator}" aria-hidden="true"></span>`:''}</h2><small>${botStatus}</small></div>
    <div class="stats">${['processing','today','total'].map((key,i)=>`<div><strong>${data?.[key]?.toLocaleString() ?? (auditMode ? '0' : '—')}</strong><small>${labels[i]}</small></div>`).join('')}</div>
  </section>`;
}

function usageView(u) {
  if (!u) return unavailable();
  const now = Date.now()+clockOffset;
  if (u.plan === 'trial') {
    const seconds = u.resetAt ? Math.max(0,Math.ceil((u.resetAt-now)/1000)) : 86400;
    const clock = [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
    return `<div class="row"><strong>${tr('Trials left','Baki percubaan')} · ${esc(u.remaining)}/3</strong>
      <small>${tr('Reset in','Tetap semula dalam')} ${clock}</small></div>` +
      (!u.resetAt ? `<small>${tr('Starts after first successful video.','Bermula selepas video pertama berjaya diproses.')}</small>` : '');
  }
  const term = u.plan === 'lifetime' ? 'Lifetime ∞' :
    Number.isFinite(u.expiresAt) ? Math.max(0,Math.ceil((u.expiresAt-now)/86400000))+tr(' days left',' hari lagi') : '—';
  return `<div class="row"><strong>${tr('Videos processed','Video diproses')} · ${esc(u.processed)}</strong><small>${term}</small></div>`;
}
function customerView() {
  if (!customer?.email) return account();
  return `<section class="account-card"><strong>${esc(customer.email)}</strong><div id="usage">${usageView(customer.usage)}</div></section>`;
}
// Keep the same DOM nodes (including the pulsing indicator) for every update.
function patchWsMonitor(panel,data) {
  const template=document.createElement('template');
  if(data?.scope==='local')panel.dataset.scope='local';
  template.innerHTML=liveMonitor(data??(panel.dataset.scope==='local'?{scope:'local'}:null));
  const next=template.content.firstElementChild;
  const icon=panel.querySelector('.ws-monitor-indicator');
  const nextIcon=next.querySelector('.ws-monitor-indicator');
  if(icon&&nextIcon&&icon.className!==nextIcon.className)icon.className=nextIcon.className;
  const fields=panel.querySelectorAll('.row > small,.stats strong,.stats small');
  const values=next.querySelectorAll('.row > small,.stats strong,.stats small');
  fields.forEach((el,i)=>{if(el.textContent!==values[i].textContent)el.textContent=values[i].textContent;});
}

function startWsMonitor(panel,service='ws') {
  let closed=false, stream=null, pollTimer=null, retryTimer=null, watchdog=null, request=null;
  let streaming=false;
  const active=()=>!closed&&panel.isConnected&&page===service&&!tiktokMaintenanceActive();
  function closeStream(){
    clearTimeout(watchdog);
    stream?.close();stream=null;streaming=false;
  }
  function stopPoll(){
    clearTimeout(pollTimer);pollTimer=null;
    request?.abort();request=null;
  }
  function stop(){
    closed=true;clearTimeout(retryTimer);closeStream();stopPoll();
  }
  function valid(data){
    if(data===null)return true;
    const count=n=>n===null||(Number.isSafeInteger(n)&&n>=0);
    if(service==='tt')return data?.scope==='local'&&typeof data.online==='boolean'&&
      [data.processing,data.today,data.total].every(n=>Number.isSafeInteger(n)&&n>=0)&&data.today<=data.total;
    const states=['online','offline','unavailable'];
    return data&&[true,false,null].includes(data.online)&&
      [data.processing,data.today,data.total].every(count)&&
      typeof data.todayComplete==='boolean'&&states.includes(data.bots?.trial)&&states.includes(data.bots?.lifetime);
  }
  function apply(data){if(active()&&valid(data))patchWsMonitor(panel,data);}
  async function poll(){
    pollTimer=null;
    if(!active()||streaming||request)return;
    const controller=new AbortController();request=controller;
    const timeout=setTimeout(()=>controller.abort(),5000);
    try{
      const response=await fetch('/api/hd/monitor/'+service,{cache:'no-store',signal:controller.signal});
      const data=response.ok?await response.json():null;
      if(request===controller&&!streaming)apply(data);
    }catch{
      if(request===controller&&!streaming)apply(null);
    }finally{
      clearTimeout(timeout);
      if(request===controller){
        request=null;
        if(active()&&!streaming)pollTimer=setTimeout(poll,15000);
      }
    }
  }
  function fallback(){
    if(!active())return;
    closeStream();
    if(!request&&!pollTimer)void poll();
    clearTimeout(retryTimer);
    retryTimer=setTimeout(connect,15000);
  }
  function arm(ms){
    clearTimeout(watchdog);
    watchdog=setTimeout(fallback,ms);
  }
  function connect(){
    if(!active())return;
    clearTimeout(retryTimer);
    if(typeof EventSource!=='function'){if(!request&&!pollTimer)void poll();return;}
    closeStream();
    let source;
    try{source=new EventSource('/api/hd/monitor/'+service+'/events');}
    catch{fallback();return;}
    stream=source;
    arm(5000); // A buffered/unsupported stream must not delay fallback.
    source.addEventListener('snapshot',event=>{
      if(!active()||stream!==source)return;
      try{
        const data=JSON.parse(event.data);
        if(!valid(data))throw Error('invalid monitor frame');
        streaming=true;stopPoll();apply(data);arm(35000);
      }catch{fallback();}
    });
    source.addEventListener('heartbeat',()=>{
      if(active()&&stream===source&&streaming)arm(35000);
    });
    source.onerror=()=>{if(active()&&stream===source)fallback();};
  }
  connect();
  return stop;
}
window.addEventListener('pagehide',()=>{monitorGeneration++;clearTimeout(monitorTimer);closeWsMonitor()});
window.addEventListener('pageshow',event=>{if(event.persisted&&['ws','tt'].includes(page))connectHD();});

function connectHD() {
  const generation=++monitorGeneration;
  closeWsMonitor();closeWsMonitor=()=>{};
  clearTimeout(monitorTimer);
  clearTimeout(accountTimer);
  const service = page;
  if (!['ws','tt'].includes(service) || tiktokMaintenanceActive()) return;
  let panel = $('liveMonitor');
  if(service==='ws'){
    if(auditMode)patchWsMonitor(panel,null);
    else closeWsMonitor=startWsMonitor(panel);
    return;
  }
  async function poll() {
    if (!panel.isConnected||generation!==monitorGeneration) return;
    const data = auditMode ? null : await hdAPI('monitor/'+service).catch(()=>null);
    if (!panel.isConnected||generation!==monitorGeneration) return;
    // Enabled local engine uses the existing bounded SSE/fallback transport.
    // Flag-off/legacy TT continues its old 15s polling path.
    if(data?.scope==='local'&&!auditMode){
      patchWsMonitor(panel,data);
      closeWsMonitor=startWsMonitor(panel,'tt');
      return;
    }
    panel.outerHTML = liveMonitor(data);
    panel = $('liveMonitor');
    if (!auditMode) monitorTimer = setTimeout(poll,15000);
  }
  poll();
  if (service !== 'tt' || auditMode) return;
  const slot = $('customerSlot');
  async function refresh() {
    if (!slot.isConnected) return;
    const result = await hdAPI('account').catch(()=>null);
    if (!slot.isConnected) return;
    customer = result;
    clockOffset = result?.now ? result.now-Date.now() : 0;
    slot.innerHTML = customerView();
    updateUpload();
    const login = slot.querySelector('.google-button');
    if (login && result?.login) {
      const url = new URL(result.login,location.origin);
      if (url.origin === location.origin) {
        login.disabled = false;
        login.onclick = () => {
          url.searchParams.set('returnTo',location.pathname+location.search);
          location.assign(url);
        };
      }
    }
    const deadline = result?.usage?.resetAt ?? result?.usage?.expiresAt;
    const untilReset = deadline - Date.now() - clockOffset;
    accountTimer = setTimeout(refresh,untilReset > 0 ? Math.min(30000,untilReset+100) : 30000);
  }
  refresh();
}
setInterval(()=>{
  if ($('usage')) $('usage').innerHTML = usageView(customer?.usage);
  if ($('auditUsage')) {
    refreshTrial();
    $('auditUsage').innerHTML = usageView(auditUsage());
  }
},1000);
function auditUsage() {
  return {plan:auditPackage,remaining:3-auditUsed,processed:auditSuccess,expiresAt:auditPackage==='monthly'?Date.now()+30*86400000:null,resetAt:auditFirst ? auditFirst+86400000 : null};
}

async function payment(scroll=false) {
  if (tiktokMaintenanceActive()) return;
  const panel = $('payment'), selected = pay;
  panel.hidden = false;
  panel.innerHTML = `<div class="row"><h2>${plan(pay)} · RM${pay==='Monthly'?'19.90':'49.90'}</h2>${btn('×','closePay')}</div>
    <form id="payForm"><div id="recipient"></div>
    <label>${tr('Google email','Emel Google')}<input type="email" id="payEmail" readonly></label>
    <label>${tr('Full name','Nama penuh')}<input id="payName" required maxlength="120" autocomplete="name" value="${esc(paymentName)}"></label>
    <label>WhatsApp<input type="tel" id="payPhone" inputmode="numeric" pattern="[0-9]{8,15}" required value="${esc(paymentPhone)}"></label>
    <label>${tr('Payment receipt','Bukti pembayaran')}<input id="receipt" type="file" accept="image/*"></label>
    <p id="receiptName">${esc(paymentReceipt?.name || '')}</p>
    <button class="primary wide" disabled>${tr('Submit payment','Hantar bayaran')}</button>
    <p role="status">${tr('Checking payment details…','Menyemak butiran bayaran…')}</p></form>`;
  if (scroll) panel.scrollIntoView({block:'start'});
  const form = $('payForm'), button = form.querySelector('button'), status = form.querySelector('[role=status]');
  const user = auditMode ? null : await hdAPI('account').catch(()=>null);
  if (!form.isConnected) return;
  if (!user?.email) {
    status.textContent = user ? tr('Sign in with Google to pay.','Log masuk dengan Google untuk membayar.') : unavailable();
    return;
  }
  $('payEmail').value = user.email;
  const info = await hdAPI('recipient'+refQuery).catch(()=>null);
  if (!form.isConnected) return;
  if (!info) {
    status.textContent = tr('Payment unavailable. Contact your admin.','Bayaran tidak tersedia. Hubungi admin anda.');
    return;
  }
  $('recipient').innerHTML = `<img class="qr" alt="DuitNow QR"><p class="center">${esc(info.recipient)} · WhatsApp ${esc(info.whatsapp)}</p>`;
  $('recipient').querySelector('img').src = info.qr;
  status.textContent = '';
  button.disabled = submitting;
  form.onsubmit = async event => {
    event.preventDefault();
    if (submitting) return;
    if (!paymentReceipt) {
      status.textContent = tr('Select a receipt.','Pilih bukti bayaran.');
      return;
    }
    submitting = button.disabled = true;
    try {
      const body = {plan:selected,fullName:paymentName,whatsapp:paymentPhone,revision:info.revision};
      body.receipt = await jpeg(paymentReceipt,1600);
      await hdAPI('requests?ref='+info.referral,body);
      paymentReceipt = null;
      paymentName = paymentPhone = '';
      form.replaceChildren(tr('Request submitted for review.','Permintaan dihantar untuk semakan.'));
    } catch (err) {
      status.textContent = err.message==='409' ? tr('Payment details changed. Reopen this form.','Butiran berubah. Buka semula borang.') :
        tr('Submission failed. Check the image and try again.','Penghantaran gagal. Semak imej dan cuba lagi.');
      button.disabled = false;
    } finally {
      submitting=false;
      if (!form.isConnected && page==='tt' && pay) payment();
    }
  };
}
