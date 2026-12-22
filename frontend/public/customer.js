const referral = new URLSearchParams(location.search).get('ref');
const refQuery = referral === null ? '' : '?ref='+encodeURIComponent(referral);
let customer, clockOffset = 0, monitorTimer, accountTimer, submitting = false;
function whyHD(service) {
  const message = service === 'ws'
    ? tr('WhatsApp compresses Status videos to save data. Fine details and small text can soften. JERUNG HD prepares your original file for Status, preserving resolution and detail where possible and avoiding extra compression before upload.',
         'WhatsApp memampatkan video Status untuk menjimatkan data. Butiran halus dan teks kecil boleh menjadi kabur. JERUNG HD menyediakan fail asal untuk Status sambil mengekalkan resolusi dan perincian asal jika boleh serta mengelakkan pemampatan tambahan sebelum muat naik.')
    : tr('TikTok re-encodes uploads for different connection speeds. Repeated exports can blur textures and fast motion. JERUNG HD keeps the original resolution and detail on compatible files by copying video streams without another compression pass.',
         'TikTok mengekod semula video untuk kelajuan internet yang berbeza. Eksport berulang boleh mengaburkan tekstur dan gerakan pantas. JERUNG HD mengekalkan resolusi dan perincian asal fail yang serasi dengan menyalin strim video tanpa pemampatan tambahan.');
  return `<section class="why-hd"><h2>${tr('Why JERUNG HD?','Kenapa JERUNG HD?')}</h2><p>${message}</p></section>`;
}

function liveMonitor(data) {
  const status = !data ? tr('Unavailable','Tidak tersedia') : data.online ? tr('Online','Dalam talian') : tr('Offline','Luar talian');
  const labels = [tr('Processing now','Sedang diproses'),tr('Processed today','Diproses hari ini'),tr('Total processed','Jumlah diproses')];
  return `<section id="liveMonitor">
    <div class="row"><h2>${tr('Live monitor','Monitor langsung')}</h2><small>${status}</small></div>
    <div class="stats">${['processing','today','total'].map((key,i)=>`<div><strong>${data?.[key]?.toLocaleString() ?? '—'}</strong><small>${labels[i]}</small></div>`).join('')}</div>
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
    const data = await hdAPI('monitor/'+service).catch(()=>null);
    if (!panel.isConnected) return;
    panel.outerHTML = liveMonitor(data);
    panel = $('liveMonitor');
    monitorTimer = setTimeout(poll,15000);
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
  return {plan:auditPackage,remaining:3-auditUsed,processed:auditSuccess,resetAt:auditFirst ? auditFirst+86400000 : null};
}

async function payment(scroll=false) {
  const panel = $('payment'), selected = pay;
  panel.hidden = false;
  panel.innerHTML = `<div class="row"><h2>${plan(pay)} · RM${pay==='Monthly'?'19.90':'49.90'}</h2>${btn('×','closePay')}</div>
    <form id="payForm"><div id="recipient"></div>
    <label>${tr('Google email','Emel Google')}<input type="email" id="payEmail" readonly></label>
    <label>${tr('Full name','Nama penuh')}<input id="payName" required maxlength="120" autocomplete="name" value="${esc(paymentName)}"></label>
    <label>WhatsApp<input type="tel" id="payPhone" inputmode="numeric" pattern="[0-9]{8,15}" required placeholder="01XXXXXXXX" value="${esc(paymentPhone)}"></label>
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
