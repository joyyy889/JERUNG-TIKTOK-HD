const referral = new URLSearchParams(location.search).get('ref');
const refQuery = referral === null ? '' : '?ref='+encodeURIComponent(referral);
let customer, clockOffset = 0, monitorTimer, accountTimer, submitting = false;
function whyHD(service) {
  const w=service==='ws';
  return `<section class="why-hd"><h2>Why JERUNG HD?</h2>
  <h3>${w?tr('Clear in your gallery, blurry on Status?','Galeri jelas, status pecah?'):tr('Shot in 4K, still blurry?','Dah rakam 4K, masih blur?')}</h3>
  <p>${w?tr('WhatsApp can compress a video to under 10 MB, softening fine details on Status.','WhatsApp boleh compress video asal hingga bawah 10 MB. Video yang cantik pun boleh jadi kabur dan pecah bila upload ke status.'):tr('TikTok transcodes uploads for playback. Compression can reduce sharpness.','TikTok akan transcode (compress) video asal bila upload. Video pun boleh jadi kabur dan pecah.')}</p>
  <strong>${tr('How does Jerung HD help?','Apa yang Jerung HD boleh bantu?')}</strong>
  <div>${tr('Preserve original resolution','Kekalkan resolusi asal')}</div><div>${tr('Retain fine details','Kekalkan detail asal')}</div><div>${tr('Avoid extra compression','Elakkan compression tambahan')}</div>
  <small>${tr('For compatible files. Platforms may still compress uploads.','Untuk video yang serasi. Platform masih boleh memampatkan video.')}</small></section>`
}
function liveMonitor(data) {
  const status = !data ? tr('Unavailable','Tidak tersedia') : data.online ? tr('Online','Dalam talian') : tr('Offline','Luar talian');
  const labels = [tr('Processing now','Sedang diproses'),tr('Processed today','Diproses hari ini'),tr('Total processed','Jumlah diproses')];
  return `<section id="liveMonitor">
    <div class="row"><h2>${page==='ws'?tr('Bot status','Status Bot'):tr('Engine status','Status Enjin')}</h2><small>${page==='ws'?'Lifetime · Trial · ':''}${status}</small></div>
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
function connectHD() {
  clearTimeout(monitorTimer);
  clearTimeout(accountTimer);
  const service = page;
  if (!['ws','tt'].includes(service)) return;
  let panel = $('liveMonitor');
  async function poll() {
    if (!panel.isConnected) return;
    const data = auditMode ? null : await hdAPI('monitor/'+service).catch(()=>null);
    if (!panel.isConnected) return;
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
