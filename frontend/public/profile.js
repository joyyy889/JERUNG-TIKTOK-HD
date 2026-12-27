let profile;
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const profileTitle = () => tr('Admin Profile','Profil Admin');
const setupIncomplete = () => profile && !(profile.qr && profile.recipient && profile.whatsapp);
const reminder = () => setupIncomplete()
  ? `<p class="setup-note">${tr('Complete your QR, recipient name and WhatsApp in Admin Profile before accepting payments.','Lengkapkan QR, nama penerima dan WhatsApp di Profil Admin sebelum menerima bayaran.')} ${current===10?'':'<button type="button" data-open-profile>'+profileTitle()+' →</button>'}</p>` : '';
function syncAvatars() {
  const initials = (profile?.name || 'Admin').trim().split(/\s+/).slice(0,2).map(s=>s[0]).join('').toUpperCase();
  document.querySelectorAll('.hd-avatar').forEach(el=>{
    el.textContent = initials;
    if (profile?.avatar) {
      const img = new Image();
      img.alt = '';
      img.src = profile.avatar;
      el.replaceChildren(img);
    }
  });
}
function profileView() {
  if (!profile) return sec(profileTitle(),tr('Admin sign-in required.','Log masuk admin diperlukan.'));
  const link = new URL('/',location.origin);
  link.searchParams.set('ref',profile.referral);
  return `<h1>${profileTitle()}</h1>${reminder()}
    <section class="personal">
      <div class="row"><span class="hd-avatar"></span><h2>${escapeHTML(profile.name)}</h2></div>
      <label>${tr('Choose or replace photo','Pilih atau ganti gambar')}<input type="file" id="photo" accept="image/*"></label>
      <div id="editor" hidden>
        <canvas width="512" height="512" id="crop"></canvas>
        <small>${tr('Drag to reposition or use the sliders.','Seret untuk mengalih atau gunakan pelaras.')}</small>
        ${[['zoom',tr('Zoom','Zum')],['x',tr('Horizontal','Mendatar')],['y',tr('Vertical','Menegak')]].map(([id,label])=>
          `<label>${label}<input id="crop-${id}" type="range" min="${id==='zoom'?1:-1}" max="${id==='zoom'?4:1}" step="0.01" value="${id==='zoom'?1:0}"></label>`).join('')}
        <button class="primary" id="savePhoto">${tr('Save photo','Simpan gambar')}</button>
        <button id="cancelPhoto">${tr('Cancel','Batal')}</button>
      </div>
      <button id="removePhoto" ${profile.avatar?'':'disabled'}>${tr('Remove photo','Buang gambar')}</button>
      <p id="photoStatus" role="status"></p>
    </section>
    <section class="personal">
      <h2>${tr('Personal payment','Bayaran peribadi')}</h2>
      <label>${tr('Referral link','Pautan rujukan')}<input id="refLink" readonly value="${escapeHTML(link.href)}"></label>
      <button id="copyLink" ${setupIncomplete()?"disabled":""}>${tr('Copy link','Salin pautan')}</button>
      <form id="personalForm">
        <label>${tr('Recipient name','Nama penerima')}<input name="recipient" required maxlength="120" value="${escapeHTML(profile.recipient)}"></label>
        <label>WhatsApp<input type="tel" inputmode="numeric" name="whatsapp" required pattern="[0-9]{8,15}" value="${escapeHTML(profile.whatsapp)}"></label>
        <label>QR<input type="file" id="payQr" accept="image/*" ${profile.qr?'':'required'}></label>
        <img id="qrPreview" alt="QR" hidden>
        <button class="primary">${tr('Save payment details','Simpan butiran bayaran')}</button>
        <p role="status"></p>
      </form>
    </section>`;
}
function bindProfile() {
  if (!profile) return;
  const canvas = $('crop'), editor = $('editor'), file = $('photo'), status = $('photoStatus');
  const zoom = $('crop-zoom'), x = $('crop-x'), y = $('crop-y');
  const ctx = canvas.getContext('2d');
  let img, drag, dx, dy;
  const error = tr('Unable to save. Check the details or select a different image.','Gagal menyimpan. Semak butiran atau pilih imej lain.');
  function draw() {
    const scale = 512/Math.min(img.width,img.height)*Number(zoom.value);
    const w = img.width*scale, h = img.height*scale;
    dx = (w-512)/2;
    dy = (h-512)/2;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0,0,512,512);
    ctx.drawImage(img,dx*(x.value-1),dy*(y.value-1),w,h);
  }
  zoom.oninput = x.oninput = y.oninput = draw;
  canvas.onpointerdown = event => {
    canvas.setPointerCapture(event.pointerId);
    drag = {x:event.clientX,y:event.clientY,left:+x.value,top:+y.value};
  };
  canvas.onpointermove = event => {
    if (!canvas.hasPointerCapture(event.pointerId)) return;
    const factor = 512/canvas.clientWidth;
    if (dx) x.value = drag.left+(event.clientX-drag.x)*factor/dx;
    if (dy) y.value = drag.top+(event.clientY-drag.y)*factor/dy;
    draw();
  };
  function cancel() {
    editor.hidden = true;
    file.value = '';
    img = null;
  }
  $('cancelPhoto').onclick = cancel;
  file.onchange = async () => {
    const chosen = file.files[0];
    editor.hidden = true;
    status.textContent = '';
    if (!chosen) return;
    try {
      const decoded = await readPhoto(chosen);
      if (file.files[0] !== chosen) return;
      img = decoded;
      zoom.value = 1;
      x.value = y.value = 0;
      draw();
      editor.hidden = false;
    } catch { status.textContent = error; }
  };
  const save = $('savePhoto'), remove = $('removePhoto');
  async function changePhoto(avatar) {
    save.disabled = remove.disabled = true;
    try {
      const result = await hdAPI('admin/avatar',{avatar});
      profile.avatar = result.avatar;
      syncAvatars();
      cancel();
      status.textContent = tr('Profile updated.','Profil dikemas kini.');
    } catch { status.textContent = error; }
    finally { save.disabled = false; remove.disabled = !profile.avatar; }
  }
  save.onclick = () => changePhoto(canvas.toDataURL('image/jpeg',.85));
  remove.onclick = () => changePhoto(null);
  $('copyLink').onclick = async event => {
    const button = event.currentTarget;
    const field = $('refLink');
    field.select();
    try {
      await navigator.clipboard.writeText(field.value);
      button.textContent = tr('Copied','Disalin');
    } catch { button.textContent = tr('Copy selected text','Salin teks dipilih'); }
  };
  const form = $('personalForm'), preview = $('qrPreview'), qr = $('payQr');
  const message = form.querySelector('p'), submit = form.querySelector('button');
  let pending;
  function display(src) {
    preview.hidden = !src;
    if (src) preview.src = src;
  }
  display(profile.qr);
  qr.onchange = async () => {
    const chosen = qr.files[0];
    pending = null;
    display(profile.qr);
    message.textContent = '';
    if (!chosen) return;
    submit.disabled = true;
    try {
      const result = await jpeg(chosen,1200);
      if (qr.files[0] !== chosen) return;
      pending = result;
      display(result);
    } catch { qr.value = ''; message.textContent = error; }
    finally { submit.disabled = false; }
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      const {recipient,whatsapp} = form.elements;
      const saved = await hdAPI('admin/profile',{recipient:recipient.value,whatsapp:whatsapp.value,qr:pending});
      Object.assign(profile,{recipient:saved.recipient,whatsapp:saved.whatsapp,qr:saved.qr});
      display(saved.qr);
      pending = null;
      qr.value = '';
      qr.required = false;
      $('copyLink').disabled = false;
      document.querySelector('.setup-note')?.remove();
      message.textContent = tr('Saved','Disimpan');
    } catch { message.textContent = error; }
    finally { submit.disabled = false; }
  };
}

async function loadRequests(offset=0) {
  const slot = $('transactions');
  if (!slot) return;
  const money = n => 'RM '+(n/100).toFixed(2);
  try {
    const result = await hdAPI('admin/requests?offset='+offset);
    if (!slot.isConnected) return;
    const state = {pending:tr('Pending','Menunggu'),activated:tr('Activated','Diaktifkan'),rejected:tr('Rejected','Ditolak')};
    slot.innerHTML = (profile.role==='owner' ? `<h2>${tr('Revenue','Hasil')} · ${money(result.revenue)}</h2>` : '') +
      (result.rows.map(r=>`<article class="tile">
        <strong>${escapeHTML(r.full_name)} · ${escapeHTML(r.package_id)} · ${money(r.amount_sen)}</strong>
        <p>${escapeHTML(r.email)} · ${escapeHTML(r.whatsapp)}</p>
        <p>${escapeHTML(r.recipient)} · ${escapeHTML(new Date(r.created_at).toLocaleString())} · ${state[r.status]}</p>
        <a class="btn" target="_blank" rel="noopener" href="/api/hd/admin/requests/${encodeURIComponent(r.id)}/receipt">${tr('View receipt','Lihat resit')} ↗</a>
      </article>`).join('') || tr('No requests yet.','Belum ada permintaan.')) +
      `<button id="prevPage" ${offset?'':'disabled'}>${tr('Previous','Sebelum')}</button>
       <button id="nextPage" ${result.more?'':'disabled'}>${tr('Next','Seterusnya')}</button>`;
    $('prevPage').onclick = () => loadRequests(offset-50);
    $('nextPage').onclick = () => loadRequests(offset+50);
  } catch { slot.textContent = tr('Requests unavailable.','Permintaan tidak tersedia.'); }
}
