const $=id=>document.getElementById(id);let lang='en',current=0;const tr=(a,b)=>lang==='bm'?b:a;
const modules=[['Overview','Ringkasan'],['Package Requests','Permintaan Pakej'],['User Management','Pengurusan Pengguna'],['Video Processing Monitor','Pemantauan Pemprosesan'],['System & Server','Sistem & Server'],['Admin Management','Pengurusan Admin'],['Activity Logs','Log Aktiviti'],['Security & Passkeys','Keselamatan & Passkey'],['Account Recovery','Pemulihan Akaun'],['Review Management','Pengurusan Ulasan']];
const names=()=>modules.map(n=>tr(...n)),disabled=(a,b,cls='')=>`<button disabled class="${cls}">${tr(a,b)}</button>`,sec=(t,b)=>`<section><h2>${t}</h2>${b}</section>`,tile=t=>`<div class="tile"><small>${t}</small><div class="metric">${!profile || new URLSearchParams(location.search).get("audit")==="1" ? "0" : "—"}</div></div>`,metrics=a=>`<div class="admin-metrics">${a.map(x=>tile(tr(...x))).join('')}</div>`,empty=()=>`<div class="empty">${tr('No live data — backend authentication required.','Tiada data langsung — pengesahan backend diperlukan.')}</div>`,filters=(items,placeholder)=>`<div class="filter"><input disabled placeholder="${placeholder}"><select disabled>${items.map(x=>`<option>${tr(...x)}</option>`).join('')}</select></div>`,table=(heads)=>`<div class="table-scroll"><table><thead><tr>${heads.map(x=>`<th>${tr(...x)}</th>`).join('')}</tr></thead><tbody><tr><td colspan="${heads.length}">${empty()}</td></tr></tbody></table></div>`,note=(a,b)=>`<p class="muted">${tr(a,b)}</p>`;
function body(){switch(current){case 0:return sec(tr('Users','Pengguna'),metrics([['Total users','Jumlah pengguna'],['Trial users','Pengguna Trial'],['Monthly users','Pengguna bulanan'],['Lifetime users','Pengguna Lifetime']]))+sec(tr('Processing statistics','Statistik pemprosesan'),metrics([['Today','Hari ini'],['Total processed','Jumlah diproses'],['In queue','Dalam giliran'],['Active workers','Worker aktif']])+empty())+sec(tr('Server overview','Ringkasan server'),metrics([['CPU','CPU'],['RAM','RAM'],['Storage','Storan']]))+sec(tr('Revenue — owner only','Hasil — pemilik sahaja'),note('Revenue is hidden until owner authentication is verified.','Hasil disembunyikan sehingga pengesahan pemilik selesai.'));case 1:return sec(tr('Package requests','Permintaan pakej'),metrics([['Pending','Menunggu'],['Activated','Diaktifkan'],['Rejected','Ditolak']])+filters([['All statuses','Semua status'],['Pending','Menunggu'],['Activated','Diaktifkan'],['Rejected','Ditolak']],tr('Search name / email','Cari nama / emel'))+table([['Customer','Pelanggan'],['Package','Pakej'],['Price','Harga'],['Receipt','Resit'],['Status','Status']])+`<div class="actions">${disabled('View Receipt','Lihat Resit','wide')}${disabled('Approve','Luluskan','approve')}${disabled('Reject','Tolak','danger')}</div>`+note('Verify actual payment before activation. Owner and Admin only.','Sahkan bayaran sebenar sebelum pengaktifan. Owner dan Admin sahaja.'));case 2:return sec(tr('User management','Pengurusan pengguna'),filters([['All packages','Semua pakej'],['Trial','Trial'],['Monthly','Bulanan'],['Lifetime','Lifetime']],tr('Search name / email','Cari nama / emel'))+table([['User ID','ID pengguna'],['Name','Nama'],['Email','Emel'],['Package','Pakej'],['Status','Status']])+`<div class="tile"><h3>${tr('Selected user details','Maklumat pengguna dipilih')}</h3>${metrics([['Registered','Berdaftar'],['Activated','Diaktifkan'],['Expiry','Luput'],['Processed','Diproses'],['Last active','Aktif terakhir']])}<div class="actions">${disabled('Activate Package','Aktifkan Pakej','primary wide')}${disabled('Complimentary (Owner)','Percuma (Owner)')}${disabled('Revoke Access','Tarik Balik Akses','danger')}</div></div>`+note('Paid activation requires receipt verification. Complimentary and revoke require a reason. Developer access is read-only.','Pengaktifan berbayar memerlukan semakan resit. Akses percuma dan penarikan balik memerlukan sebab. Akses Developer hanya baca.'));case 3:return sec(tr('Processing monitor','Pemantauan pemprosesan'),metrics([['Processing now','Sedang diproses'],['In queue','Dalam giliran'],['Completed','Selesai'],['Failed','Gagal']])+filters([['All jobs','Semua job'],['CPU','CPU'],['GPU','GPU']],tr('Search job ID / filename','Cari ID job / nama fail'))+table([['Job ID','ID job'],['Customer','Pelanggan'],['Method','Kaedah'],['Engine','Enjin'],['Progress','Kemajuan'],['Status','Status']])+`<div class="tile"><h3>${tr('Job details','Maklumat job')}</h3>${metrics([['File size','Saiz fail'],['Resolution','Resolusi'],['FPS','FPS'],['Elapsed','Masa berlalu']])}${empty()}<div class="actions">${disabled('Retry','Cuba Semula','primary')}${disabled('Cancel Job','Batal Job','danger')}</div></div>`+note('Owner/Developer may retry or cancel when authorized. Admin is read-only.','Owner/Developer boleh cuba semula atau batal jika dibenarkan. Admin hanya baca.'));case 4:return sec(tr('Server health','Kesihatan server'),metrics([['CPU usage','Penggunaan CPU'],['RAM usage','Penggunaan RAM'],['Storage','Storan'],['Uptime','Masa operasi'],['Workers','Worker'],['Network','Rangkaian']])+empty())+sec(tr('GPU workers','Worker GPU'),metrics([['Active','Aktif'],['Idle','Idle'],['Queued jobs','Job menunggu'],['Runtime','Masa operasi'],['Billing','Bil']])+empty())+sec(tr('Service health','Kesihatan servis'),table([['API','API'],['Database','Database'],['Queue','Giliran'],['Storage','Storan'],['Auto-delete','Auto-delete']]));case 5:return sec(tr('Team management','Pengurusan pasukan'),metrics([['Owners','Pemilik'],['Developers','Developer'],['Admins','Admin'],['Pending invites','Jemputan menunggu']])+table([['Member ID','ID ahli'],['Display name','Nama paparan'],['Role','Peranan'],['Status','Status']])+`<label>${tr('Invite role','Peranan jemputan')}<select disabled><option>Admin</option><option>Developer</option></select></label><div class="actions">${disabled('Create Invite','Cipta Jemputan','primary wide')}${disabled('Change Role','Tukar Peranan')}${disabled('Revoke / Cancel','Tarik Balik / Batal','danger')}</div>`+note('Owner-only. Single-use invite valid 24 hours; recipient sets name and registers passkey.','Owner sahaja. Jemputan sekali guna sah 24 jam; penerima menetapkan nama dan mendaftar passkey.'));case 6:return sec(tr('Activity logs','Log aktiviti'),filters([['All categories','Semua kategori'],['Payments','Bayaran'],['Packages','Pakej'],['Processing','Pemprosesan'],['Team','Pasukan'],['Security','Keselamatan']],tr('Search log ID / actor','Cari ID log / pelaku'))+table([['Time','Masa'],['Actor','Pelaku'],['Role','Peranan'],['Action','Tindakan'],['Target','Sasaran'],['Log ID','ID log']])+note('Append-only logs. Visibility enforced by backend role permissions.','Log tambah sahaja. Paparan dikawal oleh kebenaran peranan backend.'));case 7:return sec(tr('Passkey security','Keselamatan passkey'),note('Passkey-only sign-in. No password fallback. HTTPS and server-generated WebAuthn challenges are required.','Log masuk menggunakan passkey sahaja. Tiada kata laluan alternatif. HTTPS dan cabaran WebAuthn daripada server diperlukan.')+table([['Device','Peranti'],['Registered','Berdaftar'],['Last used','Terakhir digunakan']])+`<div class="actions">${disabled('Register Backup Passkey','Daftar Passkey Sandaran','primary wide')}${disabled('Revoke Lost Passkey','Tarik Balik Passkey Hilang','danger')}</div>`);case 8:return sec(tr('Account recovery','Pemulihan akaun'),note('Owner recovery uses a backup passkey or offline single-use recovery code. Admin/Developer recovery requires owner identity verification.','Pemulihan Owner menggunakan passkey sandaran atau kod pemulihan luar talian sekali guna. Pemulihan Admin/Developer memerlukan pengesahan identiti oleh Owner.')+`<label>${tr('Member ID','ID ahli')}<input disabled></label><div class="actions">${disabled('Issue Recovery Link','Keluarkan Pautan Pemulihan','primary wide')}${disabled('Revoke Old Sessions','Tarik Balik Sesi Lama','danger')}</div>`+note('Recovery links expire after 24 hours and may only be used once.','Pautan pemulihan luput selepas 24 jam dan hanya boleh digunakan sekali.'));}}
const navPaths=['M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z','M3 5h18v14H3zM3 10h18','M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M17 5a3 3 0 0 1 0 6','M3 5h13v14H3zM16 10l5-3v10l-5-3','M3 3h18v8H3zM3 13h18v8H3zM6 7h2M6 17h2','M12 2l8 3v7c0 5-8 10-8 10S4 17 4 12V5z','M5 4h14v18H5zM9 9h6M9 13h6M9 17h6','M7 8V6a5 5 0 0 1 10 0v2M5 8h14v13H5zM12 13v3','M10 10a5 5 0 1 1 5 5l-7 7H3v-5z'];
function navIcon(i){if(i===modules.length-1)return '★';return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${navPaths[i]}"/></svg>`}
function render(){document.documentElement.lang=lang;$('lang').textContent=lang==='en'?'EN / BM':'BM / EN';$('nav').innerHTML=`<button data-i="10"><span class="hd-avatar"></span>${profileTitle()}</button><div class="nav-title">${tr('Navigation','Navigasi')}</div>`+names().map((n,i)=>`<button type="button" data-i="${i}" class="${i===current?'active':''}" ${i===current?'aria-current="page"':''}>${navIcon(i)}<span>${n}</span></button>`).join('');syncAvatars();
if (current===10) {
  $('panel').innerHTML=profileView();
  syncAvatars();
  bindProfile();
  return;
}
if (profile && current===1) {
  $('panel').innerHTML=reminder()+sec(names()[1],'<div id="transactions"></div>');
  loadRequests();
  return;
}
if(current===modules.length-1){
  $('panel').innerHTML=sec(names()[current],'<div id="review-moderation"></div>');
  jerungReviews.mountAdmin($('review-moderation'),tr);
  return;
}
if (profile) {
  $('panel').innerHTML = `<h1>${names()[current]}</h1>` + reminder() + body();
  if (current===0) {
    const last = $('panel').lastElementChild;
    if (profile.role==='owner') {
      last.innerHTML = '<div id="transactions"></div>';
      loadRequests();
    } else last.remove();
  }
  return;
}
$('panel').innerHTML=`<div class="row"><h1>${names()[current]}</h1><span class="status">${tr('Development preview','Preview pembangunan')}</span></div><div class="auth-banner"><strong>${tr('Not authenticated','Belum disahkan')}</strong><p>${tr('Interface preview only. No live records or privileged operations are available.','Preview interface sahaja. Tiada rekod langsung atau operasi berkeistimewaan tersedia.')}</p>${disabled('Sign in with Passkey','Log masuk dengan Passkey','primary')}</div>`+body();}
const mobile=window.matchMedia('(max-width: 900px)');
function menuState(open, restoreFocus=false){open=Boolean(open&&mobile.matches);$('nav').classList.toggle('open',open);$('menu').setAttribute('aria-expanded',String(open));$('menu').setAttribute('aria-label',open?tr('Close navigation','Tutup navigasi'):tr('Open navigation','Buka navigasi'));$('menu').textContent=open?'×':'☰';$('navBackdrop').hidden=!open;document.body.classList.toggle('drawer-open',open);$('nav').inert=mobile.matches&&!open;if(restoreFocus&&mobile.matches)$('menu').focus();}
$('nav').onclick=e=>{let b=e.target.closest('[data-i]');if(b){current=Number(b.dataset.i);render();menuState(false,true);window.scrollTo(0,0)}};
$('menu').onclick=()=>menuState(!$('nav').classList.contains('open'));
$('navBackdrop').onclick=()=>menuState(false,true);
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('nav').classList.contains('open'))menuState(false,true)});
mobile.addEventListener('change',()=>menuState(false));
$('lang').onclick=()=>{lang=lang==='en'?'bm':'en';render();menuState(false)};if(new URLSearchParams(location.search).has('reviews'))current=modules.length-1;render();menuState(false);

// Admin BGM: user-initiated playback, independent of module rendering.
const adminBgm=$('adminBgm'), adminMusic=$('adminMusic');
if(adminBgm&&adminMusic){
adminBgm.volume=.2;
function updateAdminMusic(){const on=!adminBgm.paused;adminMusic.classList.toggle('on',on);adminMusic.setAttribute('aria-checked',String(on));$('adminMusicState').textContent=on?'ON':'OFF';}
adminMusic.addEventListener('click',async()=>{if(!adminBgm.paused){adminBgm.pause();return}try{await adminBgm.play()}catch(e){updateAdminMusic();$('adminMusicState').textContent='OFF';}});
adminBgm.addEventListener('play',updateAdminMusic);adminBgm.addEventListener('pause',updateAdminMusic);adminBgm.addEventListener('error',updateAdminMusic);updateAdminMusic();
}

// Keep the mobile drawer below the branded header, including when controls wrap.
const adminHeader=document.querySelector('.admin-page header');
function syncAdminHeaderHeight(){document.documentElement.style.setProperty('--admin-header-height',adminHeader.getBoundingClientRect().height+'px');}
syncAdminHeaderHeight();if(typeof ResizeObserver!=='undefined')new ResizeObserver(syncAdminHeaderHeight).observe(adminHeader);window.addEventListener('resize',syncAdminHeaderHeight);

$('headerProfile').onclick = () => {current=10; render(); menuState(false); window.scrollTo(0,0);};
hdAPI('admin/profile').then(data=>{
  profile=data;
  const signOut=$('adminSignOut');
  if(signOut) signOut.hidden=false;
  render();
},()=>{ $('headerProfile').title=tr('Admin sign-in required.','Log masuk admin diperlukan.'); });

$('panel').addEventListener('click',event=>{
  if(event.target.closest('[data-open-profile]')) $('headerProfile').click();
});
