const $=id=>document.getElementById(id),app=$('app');
let auditAccount=false,auditUsed=0,auditPackage='trial',auditSuccess=0,auditFirst=0,auditStars=0,auditText='',auditEditing=true,auditReviews={};
const auditBusy=()=>['upload','queue','process'].includes(jobStage);
const auditLimit=()=>limits[auditPackage];
const auditTag=(p=auditPackage)=>({trial:'Trial User',monthly:'Monthly User',lifetime:'Lifetime User'}[p]);
function refreshTrial(){if(auditFirst&&Date.now()-auditFirst>=86400000){auditUsed=0;auditFirst=0;}}
const canStart=()=>auditMode&&auditAccount&&file&&validSize(file.size,auditPackage)&&(auditPackage!=='trial'||auditUsed<3);
let lang='en',page='home',device='iOS',method='jerung',file=null,url=null,pkg='',contactDevice='',music=false,pay='',target='1080p',paymentName='',paymentEmail='',paymentReceipt=null,checkerLink='',policy='',playing=true,compareTime=0,meta=null,uploadError='',checkerStatus='';
const tr=(en,bm)=>lang==='bm'?bm:en,esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),btn=(label,action,cls='',disabled=false)=>`<button type="button" class="${cls}" data-action="${action}" ${disabled?'disabled':''}>${label}</button>`,sec=(title,body,id='')=>`<section ${id?`id="${id}"`:''}><h2>${title}</h2>${body}</section>`,unavailable=()=>tr('Service not connected yet.','Servis belum disambungkan.'),plan=p=>({Trial:tr('Free Trial','Percubaan Percuma'),Monthly:tr('Monthly','Bulanan'),Lifetime:'Lifetime'}[p]||p);
const limits={trial:50,monthly:300,lifetime:1000};function validSize(bytes,p){return Number.isFinite(bytes)&&bytes>0&&bytes<=limits[p]*1000000}
const logo='<img class="logo" src="assets/logo.jpg" alt="JERUNG HD">';
let manualSplit = null;
function comparison() {
  return `<figure class="comparison">
    <figcaption>${tr('See the difference','Lihat perbezaannya')}</figcaption>
    <div class="wipe">
      <video id="after" muted playsinline preload="metadata" src="assets/after.mp4"></video>
      <video id="before" muted playsinline preload="metadata" src="assets/before.mp4"></video>
      <span class="wipe-label">${tr('Regular Post','Post Biasa')}</span>
      <span class="wipe-label hd">Jerung HD</span>
      <div class="divider" aria-hidden="true"><span>‹ ›</span></div>
      <input type="range" min="0" max="100" value="50" aria-label="${tr('Compare video quality','Bandingkan kualiti video')}">
      <div class="wipe-controls">
        <button type="button" id="toggleCompare"></button>
        <button type="button" id="restartCompare" aria-label="${tr('Replay','Ulang')}">↻</button>
      </div>
    </div>
    <small id="compareStatus" role="status"></small>
  </figure>`;
}

function methodHint() {
  if (method === 'resolution') return '';
  const hint = method === 'jerung'
    ? tr('H.264/HEVC videos, including supported HDR videos, are stream-copied without re-encoding.',
         'Strim video H.264/HEVC, termasuk video HDR yang disokong, disalin tanpa pengekodan semula.')
    : tr('Convert SDR to HDR and automatically enhance existing HDR videos.',
         'Tukar SDR kepada HDR dan tingkatkan kualiti video HDR sedia ada secara automatik.');
  return `<small class="method-hint">${hint}</small>`;
}

function tiktokCards() {
  return `<div class="tt-links">
    <section><h3>${tr('TikTok Tutorial','Tutorial TikTok')}</h3><small>${tr('Coming Soon','Akan Datang')}</small></section>
    <section><a href="https://www.tiktok.com/@jerunghd" target="_blank" rel="noopener noreferrer">
      <h3>${tr('Business TikTok','TikTok Perniagaan')}</h3><span>@jerunghd ↗</span>
    </a></section>
  </div>`;
}
const wsPackages = {
  Weekly: {label: ['Weekly', 'Mingguan'], price: 'RM10', duration: ['7 days', '7 hari'], max: 100},
  Monthly: {label: ['Monthly', 'Bulanan'], price: 'RM25', duration: ['30 days', '30 hari'], max: 150},
  Lifetime: {label: ['Lifetime', 'Seumur Hidup'], price: 'RM80', duration: ['Lifetime', 'Seumur hidup'], max: 200},
  Trial: {label: ['Free Trial', 'Percubaan Percuma'], price: ['FREE', 'PERCUMA'], duration: ['3 free uses', '3 kali penggunaan percuma'], max: 100}
};

function wsPrice(key) {
  return key === 'Trial' ? tr(...wsPackages.Trial.price) : wsPackages[key].price;
}

function wsPackageLimit(max) {
  return tr(`Max ${max} MB/video`, `Maksimum ${max} MB/video`);
}

const iosGuide = document.getElementById('ios-guide');
const iosVideo = iosGuide.querySelector('video');

document.addEventListener('click', event => {
  const trigger = event.target.closest('#watch-ios, #watch-android');
  if (!trigger || iosGuide.open) return;
  const android = trigger.id === 'watch-android';
  const label = 'JERUNG HD · WhatsApp ' + (android ? 'Android' : 'iOS');
  iosGuide.setAttribute('aria-label', label);
  iosVideo.setAttribute('aria-label', label);
  iosGuide.querySelector('button').setAttribute('aria-label', tr('Close tutorial','Tutup tutorial'));
  iosGuide.showModal();
  audioState();
  iosVideo.src = android ? 'assets/jerung-android.mp4' : 'assets/jerung-ios.mp4';
  iosVideo.play().catch(() => {}); // Native controls remain usable if autoplay is blocked.
});
iosGuide.addEventListener('click', event => {
  if (event.target === iosGuide || event.target.closest('button')) iosGuide.close();
});
iosGuide.addEventListener('close', () => {
  if (iosGuide.open) return;
  iosVideo.pause();
  iosVideo.removeAttribute('src');
  iosVideo.load();
  audioState();
});
window.addEventListener('pagehide', () => iosGuide.close());

function how() {
  const steps = [
    tr('Open JERUNG HD on WhatsApp.', 'Buka JERUNG HD di WhatsApp.'),
    tr('Send video as Document.', 'Hantar video sebagai Dokumen.'),
    tr('Wait for processing to complete.', 'Tunggu pemprosesan selesai.')
  ];
  if (device === 'Android') {
    steps.push(
      tr('Log in to WhatsApp Web.', 'Log masuk ke WhatsApp Web.'),
      tr('Forward the processed video directly to WhatsApp Status via WhatsApp Web.', 'Majukan video yang telah diproses terus ke WhatsApp Status melalui WhatsApp Web.')
    );
  } else {
    steps.push(tr('Forward directly to WhatsApp Status.', 'Forward terus ke WhatsApp Status.'));
  }
  steps.push(tr('Add a caption and post.', 'Masukkan caption dan post.'));
  const packageLimits = Object.values(wsPackages)
    .map(({label, max}) => `${tr(...label)} ${max} MB`).join(' · ');
  return sec(tr('How It Works', 'Cara Penggunaan'), `
    <div class="grid">${btn('iOS','device:iOS',device==='iOS'?'active':'')}${btn('Android','device:Android',device==='Android'?'active':'')}</div>
    <ol>${steps.map(step => `<li>${step}</li>`).join('')}</ol>
    <div class="tile">${tr('Do not save to Gallery, re-edit, add music or mention/tag people.','Jangan simpan ke Galeri, edit semula, tambah lagu atau mention/tag individu.')}${device==='Android'?'<br>'+tr('Do not complete the download.','Jangan muat turun sehingga habis.'):''}</div>
    <button type="button" id="watch-${device.toLowerCase()}" class="btn wide" aria-haspopup="dialog" aria-controls="ios-guide">${tr('Watch Tutorial','Tonton Tutorial')}</button>
    <p class="ws-guide-limits muted">${tr('Package limits per video', 'Had setiap video mengikut pakej')} · ${packageLimits}</p>
  `, 'how');
}

function wsPlans() {
  const commonFeatures = points(
    ['Unlimited usage', 'All resolutions & FPS', 'Auto Split system', 'iOS & Android support'],
    ['Penggunaan tanpa had', 'Semua resolusi & FPS', 'Sistem Auto Split', 'Sokongan iOS & Android']
  );
  const paid = ['Weekly', 'Monthly', 'Lifetime'].map(key => {
    const {label, duration, max} = wsPackages[key];
    const lifetime = key === 'Lifetime';
    return `<article class="membership-card${lifetime ? ' ws-lifetime' : ''}">
      <h3>${tr(...label)}</h3>
      ${lifetime ? `<span class="ws-best-value">${tr('BEST VALUE', 'PALING BERBALOI')}</span>` : ''}
      <div>${lifetime ? '<s>RM100</s>' : ''}<div class="price">${wsPrice(key)}</div>
      ${lifetime ? `<small class="promo">${tr('Limited Time Promo', 'Promosi Masa Terhad')}</small>` : ''}
      <div>${tr(...duration)}</div><small>${wsPackageLimit(max)}</small></div>
      ${commonFeatures}
      ${btn(tr('Choose', 'Pilih') + ' ' + tr(...label), 'contact:' + key, 'primary wide')}
    </article>`;
  }).join('');
  const trial = wsPackages.Trial;
  return sec(tr('CHOOSE YOUR PACKAGE', 'PILIH PAKEJ ANDA'), `<div class="ws-package-grid">
    ${paid}
    <article class="tile ws-trial">
      <div><h3>${tr(...trial.label)} · ${wsPrice('Trial')}</h3>
      <small>${tr(...trial.duration)} · ${wsPackageLimit(trial.max)}</small>
      <small>${tr('All resolutions & FPS · Auto Split · iOS & Android', 'Semua resolusi & FPS · Auto Split · iOS & Android')}</small></div>
      ${btn(tr('Try Now', 'Cuba Sekarang'), 'contact:Trial')}
    </article>
  </div>`, 'ws-packages');
}
function points(en,bm){return `<ul class="feature-list">${(lang==='bm'?bm:en).map(t=>`<li>${t}</li>`).join('')}</ul>`}
function butterflyDefs(id){return `<defs><linearGradient id="${id}-pink" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#fbcfe8"/><stop offset="100%" stop-color="#ec4899"/></linearGradient></defs>`}
function butterfly(id,cls,anchor,index,angle,scale){return `<g class="headline-butterfly" data-anchor="${anchor}" data-letter="${index}" data-angle="${angle}" data-scale="${scale}" visibility="hidden"><g class="${cls}"><path d="M0 0C-17 -24 -28 -13 -15 2Q-22 17 -7 13L0 0M0 0C17 -24 28 -13 15 2Q22 17 7 13L0 0" fill="url(#${id}-pink)" stroke="#f9a8d4" stroke-width=".7"/><path d="M0 0L-14 -11M0 0L14 -11M0 0L-12 9M0 0L12 9" stroke="white" fill="none" opacity=".35"/><circle cx="-12" cy="-7" r="2.5" fill="white" opacity=".5"/><circle cx="12" cy="-7" r="2.5" fill="white" opacity=".5"/></g><ellipse cy="1" rx="1.6" ry="9" fill="#be185d"/><path d="M0 -7L-5 -15M0 -7L5 -15" stroke="#f9a8d4" fill="none"/></g>`}
function positionHeadlineButterflies(){document.querySelectorAll('.headline-butterfly').forEach(b=>{const t=b.ownerSVGElement.querySelector('[data-word="'+b.dataset.anchor+'"]');if(!t)return;try{const i=Math.min(Number(b.dataset.letter),t.getNumberOfChars()-1);const q=t.getExtentOfChar(i);b.setAttribute('transform',`translate(${q.x+q.width*.5} ${q.y+q.height*.18}) rotate(${b.dataset.angle}) scale(${b.dataset.scale})`);b.setAttribute('visibility','visible')}catch(e){}})}
function headline(){return `<div class="editorial-hero" role="heading" aria-level="2" aria-label="${tr('Upload up to 4K without losing quality','Upload sehingga 4K tanpa pecah')}"><svg viewBox="0 -10 340 185" aria-hidden="true">${butterflyDefs('ttbf')}<text data-word="upload" x="20" y="46" fill="#fff" font-size="44" font-weight="900" letter-spacing="-2">UPLOAD</text><text x="27" y="76" fill="#a9bfce" font-size="19" font-weight="700" letter-spacing="5">${tr('UP TO','SEHINGGA')}</text><text x="15" y="155" fill="#38c8f4" font-size="96" font-weight="900" letter-spacing="-7" font-style="italic">4K</text><text x="166" y="115" fill="#fff" font-size="${lang==='bm'?30:25}" font-weight="900" font-style="italic">${tr('WITHOUT','TANPA')}</text><text data-word="end" x="174" y="151" fill="#fff" font-size="${lang==='bm'?38:24}" font-weight="900" font-style="italic" letter-spacing="-1">${tr('QUALITY LOSS','PECAH')}</text><path d="M174 163H310M240 20H310M265 28H310" stroke="#38c8f4" stroke-width="2"/>${butterfly('ttbf','bf-tt-one','upload',5,24,.58)}${butterfly('ttbf','bf-tt-two','end',0,-30,.52)}</svg></div>`}
function wsHeadline(){return `<div class="editorial-hero ws-editorial" role="heading" aria-level="2" aria-label="${tr('Upload HD status without quality loss','Upload status HD tanpa pecah')}"><svg viewBox="0 -8 340 205" aria-hidden="true">${butterflyDefs('wsbf')}<defs><linearGradient id="ws-hd-green" x1="0" y1="0" x2=".8" y2="1"><stop stop-color="#a7f3d0"/><stop offset="100%" stop-color="#16a34a"/></linearGradient></defs><text data-word="upload" x="25" y="35" font-size="20" font-weight="750" letter-spacing="8" fill="#a3c2b5">UPLOAD</text><text x="15" y="94" font-size="58" font-weight="900" letter-spacing="-3" fill="#fff">STATUS</text><text x="14" y="174" font-size="106" font-weight="900" font-style="italic" letter-spacing="-8" fill="url(#ws-hd-green)">HD</text><text data-word="without" x="181" y="131" font-size="${lang==='bm'?32:25}" font-weight="900" font-style="italic" fill="#fff">${tr('WITHOUT','TANPA')}</text><text x="181" y="165" font-size="${lang==='bm'?36:21}" font-weight="900" font-style="italic" fill="#fff">${tr('QUALITY LOSS','PECAH')}</text><path d="M181 178H309" stroke="#4ade80" stroke-width="3"/><path d="M258 23H310M278 31H310" stroke="#4ade80" stroke-width="2" opacity=".7"/>${butterfly('wsbf','bf-ws-one','upload',1,18,.58)}${butterfly('wsbf','bf-ws-two','without',0,-25,.55)}</svg></div>`}

const googleIcon=`<svg viewBox="0 0 48 48" width="22" height="22" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5Z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6C44.4 38.04 46.98 31.91 46.98 24.55Z"/><path fill="#FBBC05" d="M10.53 28.59A14.44 14.44 0 0 1 9.75 24c0-1.59.27-3.13.78-4.59l-7.98-6.19A23.86 23.86 0 0 0 0 24c0 3.88.93 7.54 2.55 10.78Z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.91-5.8l-7.73-6c-2.15 1.45-4.92 2.3-8.18 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.65 48 24 48Z"/></svg>`;
function auditReview(){const eligible=auditAccount&&auditSuccess>0;const rows=Object.entries(auditReviews);const avg=rows.length?(rows.reduce((a,[,r])=>a+r.stars,0)/rows.length).toFixed(1):'—';return sec(tr('Rating & Review','Penilaian & Ulasan'),`<div class="center"><div class="price">${avg} / 5</div><small>${rows.length} ${tr('audit reviews','ulasan audit')}</small></div><div class="tile"><small class="audit-label">${tr('AUDIT ONLY · Simulated reviews','AUDIT SAHAJA · Ulasan simulasi')}</small>${eligible?`<p class="audit-cyan">✓ ${tr('Eligible to review','Layak memberikan ulasan')}</p><strong>Joy (${auditTag()})</strong>${auditEditing?`<div class="audit-rating">${[1,2,3,4,5].map(n=>btn(n<=auditStars?'★':'☆','auditStar:'+n,n<=auditStars?'selected':'')).join('')}</div><label>${tr('Your review','Ulasan anda')}<textarea id="auditReviewText" maxlength="1000" rows="3">${esc(auditText)}</textarea></label>${btn(tr('Submit Review','Hantar Ulasan'),'auditSubmit','primary wide',!auditStars||!auditText.trim())}`:`<p>✓ ${tr('Review submitted successfully','Ulasan berjaya dihantar')}</p>${btn(tr('Edit Review','Edit Ulasan'),'auditEdit','wide')}`}`:`<p>🔒 ${tr('Sign in and complete at least one successful processing to review.','Log masuk dan lengkapkan sekurang-kurangnya satu pemprosesan berjaya untuk mengulas.')}</p>`}</div>${rows.map(([p,r])=>`<div class="tile audit-review-card"><strong>Joy <small>(${auditTag(p)})</small></strong><div class="stars">${'★'.repeat(r.stars)+'☆'.repeat(5-r.stars)}</div><p>${esc(r.text)}</p><small>${tr('Verified · Audit simulation','Disahkan · Simulasi audit')}</small></div>`).join('')}`,'auditReviewPanel')}
function refreshAuditPanels(){if(page!=='tt')return;const a=$('auditAccountPanel'),r=$('auditReviewPanel');if(a)a.outerHTML=account();if(r)r.outerHTML=auditReview();}
function account(){refreshTrial();if(!auditAccount)return `<div class="google-entry">${btn(googleIcon+tr('Sign in with Google','Log masuk dengan Google'),'googleAudit','google-button',!auditMode)}<small>${tr('3 free trials for new users · Max 50 MB','3 percubaan percuma untuk pengguna baharu · Maks 50 MB')}</small>${auditMode?`<small>${tr('Audit only — simulated sign-in','Audit sahaja — simulasi log masuk')}</small>`:''}</div>`;return `<section class="account-card" id="auditAccountPanel"><div class="row"><div class="account-avatar">J</div><div class="account-name"><strong>Joy</strong><small>example@gmail.com · ${auditTag()}</small></div>${btn('↪','googleOut','',auditBusy())}</div><hr><small class="audit-label">Audit Package Switcher</small><div class="audit-package-switch">${['trial','monthly','lifetime'].map(p=>btn(p[0].toUpperCase()+p.slice(1),'auditPackage:'+p,p===auditPackage?'active':'',auditBusy())).join('')}</div><div class="row"><strong>${tr('Trial Usage','Penggunaan Trial')}</strong><strong class="account-count">${auditPackage==='trial'?(3-auditUsed)+'/3':tr('Unlimited','Tanpa had')}</strong></div>${auditPackage==='trial'?`<div class="trial-bars">${[1,2,3].map(n=>`<i class="${n<=3-auditUsed?'used':''}"></i>`).join('')}</div>`:''}<div class="row"><small>${tr('Upload limit','Had muat naik')}</small><strong>${auditPackage==='lifetime'?'1 GB':auditLimit()+' MB'}</strong></div><div class="row"><small>${tr('Resolution limit','Had resolusi')}</small><strong>${auditPackage==='trial'?'1080p HD':tr('All resolutions','Semua resolusi')}</strong></div><p><small>${auditPackage==='trial'?tr('Trial resets 24 hours after first successful use.','Trial ditetapkan semula 24 jam selepas penggunaan berjaya pertama.'):''}</small></p><small>${tr('Successful processing','Pemprosesan berjaya')}: ${auditSuccess}</small>${btn(tr('Reset Audit','Reset Audit'),'auditReset','wide',auditBusy())}</section>`}
const methodIcons={jerung:'🦈',hdr:'<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="4"/><path d="M12 1v4m0 14v4M1 12h4m14 0h4M4 4l3 3m10 10 3 3M4 20l3-3M17 7l3-3"/></svg>',resolution:'<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 11V8h3m2 8h3v-3M8 8l8 8"/></svg>'};
function plans(){return sec(tr('Choose Your Package','Pilih Pakej'),`<div class="grid packages">
  <article class="membership-card trial">
    <h3>${tr('Free Trial','Percubaan Percuma')}</h3>
    <strong class="trial-limit">${tr('3x free each day','3x percuma setiap hari')}</strong>
    <ul class="feature-list">
      <li>${limits.trial} MB/video</li>
      <li>${tr('Max 1080p','Maksimum 1080p')}</li>
    </ul>
    ${btn(tr('Try Now','Cuba Sekarang'),'tryTrial','primary wide')}
  </article>
  ${[['Monthly','29.90','19.90','300 MB'],['Lifetime','89.90','49.90','1 GB']].map(([p,o,n,l])=>`<div class="membership-card ${p==='Lifetime'?'lifetime':''}"><h3>${plan(p)}</h3><s>RM${o}</s><div class="price">RM${n}</div><ul class="feature-list"><li>${l}/video</li><li>${tr('Unlimited processing','Pemprosesan tanpa had')}</li><li>${tr('All resolutions & FPS','Semua resolusi & FPS')}</li><li>${tr('All processing methods','Semua kaedah pemprosesan')}</li><li>${p==='Lifetime'?tr('One payment, lifetime access','Bayar sekali, akses lifetime'):tr('Full access for 30 days','Akses penuh 30 hari')}</li></ul>${btn(tr('Buy ','Beli ')+plan(p),'pay:'+p,'primary wide')}</div>`).join('')}</div>`)+`<section id="payment" ${pay?'':'hidden'}></section>`}
function render(){const old=$('before');if(old){compareTime=old.currentTime||0;old.pause();$('after')?.pause()}$('preview')?.pause();document.documentElement.lang=lang;document.body.dataset.page=page;document.documentElement.style.setProperty('--accent',page==='ws'?'#65efbc':page==='checker'?'#38bdf8':'#4de6ff');$('back').hidden=page==='home';$('language').textContent=lang==='en'?'EN / BM':'BM / EN';let title=page==='ws'?'JERUNG WS HD':page==='home'?'JERUNG HD':'JERUNG TIKTOK HD';let html=`<div class="premium-brand">${logo}<div><h1>${title}</h1><div class="tag">PRESERVE UR QUALITY</div></div></div><div class="music-row"><span>${tr('Music','Muzik')}</span><button class="music-switch ${music?'on':''}" role="switch" aria-checked="${music}" aria-label="Music" data-action="music"><i></i></button><small>${music?'ON':'OFF'}</small></div>`;
if(page==='home')html+=`<div class="original-home"><div class="jh-hero"><div class="jh-kicker">${tr('PREMIUM VIDEO PROCESSING','PEMPROSESAN VIDEO PREMIUM')}</div><h1>${tr('Share in HD.','Kongsi dalam HD.')}</h1><p>${tr('','')}</p><p>${tr('','')}</p></div><div class="jh-card jh-green"><h2><svg height="32" viewBox="0 0 32 32" width="32"><rect fill="#25d366" height="32" rx="8" width="32"></rect><path d="M7 24l1.4-5A10 10 0 1 1 13 25z" fill="none" stroke="white" stroke-width="1.8"></path><path d="M11 9c-2 0-3 2-2 5 2 5 6 8 10 8 3 0 4-3 3-4l-4-2-2 2c-3-1-4-3-5-5l2-1z" fill="white"></path></svg> WHATSAPP HD</h2><div class="jh-kicker green">${tr('WHATSAPP STATUS OPTIMIZATION','PENGOPTIMUMAN STATUS WHATSAPP')}</div><p>${tr('Preserve your WhatsApp Status video quality.','Kekalkan kualiti video WhatsApp Status.')}</p><ul class="jh-list jh-features"><li>${tr('HD Quality','Kualiti HD')}</li><li>${tr('Reduced Compression','Kurangkan Mampatan')}</li><li>${tr('Easy Processing','Pemprosesan Mudah')}</li></ul><button class="jh-action" data-action="go:ws">${tr('Explore WhatsApp HD','Terokai WhatsApp HD')}</button></div><div class="jh-card"><h2><svg height="32" viewBox="0 0 32 32" width="32"><rect fill="#050609" height="32" rx="8" width="32"></rect><g fill="none" stroke-width="3.5"><path d="M18 5v17a5 5 0 1 1-5-5M18 5q1 7 9 8" stroke="#25f4ee" transform="translate(-1 1)"></path><path d="M18 5v17a5 5 0 1 1-5-5M18 5q1 7 9 8" stroke="#fe2c55" transform="translate(1 -1)"></path><path d="M18 5v17a5 5 0 1 1-5-5M18 5q1 7 9 8" stroke="white"></path></g></svg> TIKTOK HD</h2><div class="jh-kicker">${tr('TIKTOK VIDEO OPTIMIZATION','PENGOPTIMUMAN VIDEO TIKTOK')}</div><p>${tr('Optimize your videos for TikTok.','Optimumkan video untuk TikTok.')}</p><ul class="jh-list jh-features blue"><li>${tr('Optimized Video','Video Dioptimumkan')}</li><li>${tr('TikTok-Friendly','Sesuai untuk TikTok')}</li><li>${tr('Preserve Quality','Kekalkan Kualiti')}</li></ul><button class="jh-action jh-blue" data-action="go:tt">${tr('Explore TikTok HD','Terokai TikTok HD')}</button></div></div>`;
if(page==='checker')html+=sec('JERUNG ANALYTICS',`<p>${tr('Check public TikTok video information.','Semak maklumat video TikTok awam.')}</p><label>${tr('TikTok video link','Pautan video TikTok')}<input id="link" type="url" value="${esc(checkerLink)}" placeholder="https://www.tiktok.com/..."></label>${btn(tr('Check Link','Semak Pautan'),'check','primary wide')}<p id="checkstatus" role="status"></p><div class="grid">${[tr('Video details','Maklumat video'),tr('Technical metadata','Metadata teknikal'),tr('Performance','Prestasi'),tr('Author & caption','Pengarang & caption')].map(n=>`<div class="tile">${n}<p>—</p></div>`).join('')}</div><small>${unavailable()}</small>`);
if(page==='ws')html+=wsHeadline()+comparison()+sec(tr('Bot Live Monitor','Pemantauan Bot'),`<div class="grid">${['Lifetime Bot','Trial Bot',tr('Processing Now','Sedang Diproses'),tr('In Queue','Dalam Giliran'),tr('Processed Today','Diproses Hari Ini'),tr('Total Processed','Jumlah Diproses')].map(x=>`<div class="tile">${x}<h3>—</h3></div>`).join('')}</div><small>${unavailable()}</small>`)+how()+wsPlans()+'<section id="contact" hidden></section>'+'<section id="live-reviews"></section>';
if(page==='tt')html+=headline()+comparison()+`<section class="engine-line"><h2>${tr('Engine status','Status enjin')}</h2><small>${tr('Not connected','Belum disambungkan')}</small></section>`+account()+sec(tr('Processing Method','Kaedah Pemprosesan'),`<div class="method-grid">${[['jerung','Jerung Method'],['hdr',tr('Automated HDR Enhancement','Peningkatan HDR Automatik')],['resolution',tr('Choose your preferred resolution','Pilih resolusi pilihan anda')]].map(([v,n])=>`<button type="button" data-action="method:${v}" aria-pressed="${method===v}" class="tile method-choice ${method===v?'active':''}"><span class="method-symbol">${methodIcons[v]}</span><span>${n}</span></button>`).join('')}</div>${methodHint()}<div id="resolution" ${method==='resolution'?'':'hidden'}><label>${tr('Target resolution','Resolusi sasaran')}<select id="target">${['720p','1080p','1440p','2160p'].map(v=>`<option value="${v}" ${v===target?'selected':''} ${auditPackage==='trial'&&['1440p','2160p'].includes(v)?'disabled':''}>${({'720p':'720p','1080p':'HD','1440p':'2K','2160p':'4K'})[v]}</option>`).join('')}</select></label><small>${auditPackage==='trial'?tr('Trial preview limit: 1080p. Upgrade required for 2K/4K.','Had preview Trial: 1080p. Naik taraf untuk 2K/4K.'):tr('All resolutions available.','Semua resolusi tersedia.')}</small></div>`)+uploadPanel()+workflow()+plans()+sec(tr('Activate Package via WhatsApp','Aktifkan Pakej melalui WhatsApp'),btn(plan('Monthly'),'contact:Monthly','wide')+btn('Lifetime','contact:Lifetime','wide'))+'<section id="contact" hidden></section>'+(auditMode?auditReview():'<section id="live-reviews"></section>')+`<div class="checker-entry">${btn('TikTok Checker ↗','go:checker','primary wide')}</div>`+tiktokCards();
app.innerHTML=html;if($('live-reviews'))jerungReviews.mountPublic($('live-reviews'),page,tr);positionHeadlineButterflies();$('foot').innerHTML=`${page==='home'?'':`${btn(tr('Terms & Conditions','Terma & Syarat'),'policy:terms')} ${btn(tr('How It Works','Cara Penggunaan'),'policy:how')} ${btn(tr('Privacy Policy','Polisi Privasi'),'policy:privacy')}`}<section id="policy" hidden></section><p class="tag">POWERED BY JERUNG ENGINE</p>© ${new Date().getFullYear()} JERUNG HD. ${tr('All Rights Reserved.','Hak Cipta Terpelihara.')}<p>Designed for Quality. Built for Everyone.</p>`;if(page==='tt'){if(file)showFile();jobView();if(uploadError)$('meta').textContent=uploadError;if(pay)payment();}if(pkg&&$('contact'))contact(false);if(policy)showPolicy(false);if(page==='ws'||page==='tt')sync();if(page==='checker'&&checkerStatus)$('checkstatus').textContent=checkerStatus;audioState();}
// Audit simulation is opt-in via ?audit=1. Never sends a video or creates a real job.
const auditMode=new URLSearchParams(location.search).get('audit')==='1';
let jobStage='idle',jobProgress=0,jobQueue=3,jobElapsed=0,jobExpiry=0,jobTimer=null,jobFail=false,sample=false;
function uploadPanel(){return `<section id="uploadPanel" ${jobStage==='idle'?'':'hidden'}><h2>${tr('Upload Video','Muat Naik Video')}</h2><label class="audit-upload" for="videoFile" ${file?'hidden':''}><span class="upload-icon">⇧</span><strong>${tr('Choose Video','Pilih Video')}</strong><small>MP4 / MOV · ${tr('Max','Maks')} ${auditLimit()} MB</small></label><input id="videoFile" class="audit-file" type="file" accept="video/mp4,video/quicktime,.mp4,.mov"><video id="preview" controls playsinline preload="metadata" hidden></video><div id="samplePreview" class="audit-upload" ${sample?'':'hidden'}>▶ ${tr('Sample video selected','Video contoh dipilih')}</div><p id="meta" role="status"></p><div id="fileMetadata" class="audit-meta" ${file?'':'hidden'}></div>${btn(tr('Remove Video','Buang Video'),'remove','wide',!file)}${auditMode?btn(tr('Use Sample Video','Guna Video Contoh'),'sample','wide',!!file):''}${btn(tr('Continue →','Teruskan →'),'startJob','primary wide',!canStart())}<small>${auditMode?tr('AUDIT MODE · Simulated processing only. No upload to server.','MOD AUDIT · Simulasi sahaja. Tiada muat naik ke server.'):tr('Local preview only. Sign-in and processing API required.','Preview setempat sahaja. Log masuk dan API pemprosesan diperlukan.')}</small>${auditMode?`<label class="audit-check"><input type="checkbox" id="simulateError" ${jobFail?'checked':''}> ${tr('Simulate processing error (audit only)','Simulasi ralat (audit sahaja)')}</label>`:''}</section>`}
function workflow(){return `<section id="jobPanel" ${jobStage==='idle'?'hidden':''}></section>`}
const jobTime=n=>`${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;
function jobView(scroll=false){const el=$('jobPanel');if(!el)return;el.hidden=jobStage==='idle';$('uploadPanel').hidden=jobStage!=='idle';if(jobStage==='idle')return;let step={upload:0,queue:1,process:2,done:3,error:2}[jobStage];let h=`<div class="audit-steps">${[tr('Upload','Muat naik'),tr('Queue','Giliran'),tr('Processing','Proses'),tr('Download','Muat turun')].map((n,i)=>`<span class="${i<=step?'current':''}">${n}</span>`).join('<i></i>')}</div><small class="audit-label">${tr('AUDIT SIMULATION · No actual processing','SIMULASI AUDIT · Tiada pemprosesan sebenar')}</small>`;const bar=()=>`<div class="progress" role="progressbar" aria-valuenow="${jobProgress}" aria-valuemin="0" aria-valuemax="100"><span style="width:${jobProgress}%"></span></div>`;const size=(file?.size||0)/1000000;const cancel=btn(tr('Cancel','Batal'),'cancelJob','wide audit-danger');
if(jobStage==='upload')h+=`<div class="row"><h2>${tr('Uploading Video','Memuat Naik Video')}</h2><strong class="audit-cyan">${jobProgress}%</strong></div>${bar()}<div class="row"><small>${(size*jobProgress/100).toFixed(1)} / ${size.toFixed(2)} MB</small><small>4.2 MB/s</small></div><p>${tr('Estimated time','Anggaran masa')}: ${Math.max(1,Math.ceil((100-jobProgress)/15))}s</p>${cancel}`;
if(jobStage==='queue')h+=`<div class="center"><div class="audit-ring"></div><h2>${tr('Waiting in Queue','Menunggu Giliran')}</h2><small>${tr('Your queue position','Kedudukan giliran anda')}</small><div class="audit-number">#${jobQueue}</div><p>${tr('Your video will be processed shortly.','Video anda akan diproses sebentar lagi.')}</p></div>${cancel}`;
if(jobStage==='process')h+=`<div class="row"><h2>${tr('Processing Video','Memproses Video')}</h2><strong class="audit-cyan">${jobProgress}%</strong></div><small>${esc(({jerung:'JERUNG METHOD',hdr:'HDR',resolution:'CHANGE RESOLUTION'})[method])}</small>${bar()}<p class="audit-cyan">● ${jobProgress<20?tr('Analyzing video...','Menganalisis video...'):jobProgress<85?tr('Optimizing video quality...','Mengoptimumkan video...'):tr('Finalizing & validating video...','Memuktamadkan dan mengesahkan video...')}</p><div class="row"><small>${tr('Elapsed','Masa berlalu')}: ${jobElapsed}s</small><small>ETA: ~${Math.max(1,Math.ceil((100-jobProgress)/10))}s</small></div>${cancel}`;
if(jobStage==='done')h+=`<div class="center"><div class="audit-success">✓</div><h2>${tr('Processing Completed','Pemprosesan Selesai')}</h2><p>JERUNG_HD.mp4 · ${size.toFixed(2)} MB (${tr('sample','contoh')})</p></div><div class="audit-upload"><small>${tr('Download expires in','Muat turun luput dalam')}</small><div id="jobCountdown" class="audit-number">${jobTime(Math.max(0,Math.ceil((jobExpiry-Date.now())/1000)))}</div></div><p><small>${tr('Production files will be deleted after 10 minutes or completed download. No processed file exists in this audit.','Fail production akan dipadam selepas 10 minit atau muat turun selesai. Tiada fail diproses dalam audit ini.')}</small></p>${btn(tr('Download Video','Muat Turun Video'),'demoDownload','primary wide',Date.now()>=jobExpiry)}<p id="jobNotice" role="status"></p>${btn(tr('Process Another Video','Proses Video Lain'),'resetJob','wide')}`;
if(jobStage==='error')h+=`<div class="center"><div class="audit-success audit-failure">!</div><h2>${tr('Processing Failed','Pemprosesan Gagal')}</h2><p>${tr('Unable to process your video. Please try again.','Video tidak dapat diproses. Cuba semula.')}</p><small>${tr('Trial usage has not been deducted.','Penggunaan Trial tidak ditolak.')}</small></div>${btn(tr('Try Again','Cuba Semula'),'retryJob','primary wide')}${btn(tr('Choose Another Video','Pilih Video Lain'),'resetJob','wide')}`;el.innerHTML=h;if(scroll)el.scrollIntoView({behavior:'smooth',block:'start'});}
function stopJob(){clearInterval(jobTimer);jobTimer=null}function resetJob(clear=false){stopJob();jobStage='idle';if(clear){if(url)URL.revokeObjectURL(url);url=file=meta=null;sample=false;uploadError=''}render()}
function startJob(){refreshTrial();if(!canStart()||!['idle','error'].includes(jobStage))return;stopJob();$('preview')?.pause();jobStage='upload';jobProgress=0;jobQueue=3;jobElapsed=0;refreshAuditPanels();jobView(true);jobTimer=setInterval(()=>{if(jobStage==='upload'){jobProgress=Math.min(100,jobProgress+10);if(jobProgress===100)jobStage='queue'}else if(jobStage==='queue'){if(--jobQueue===0){jobStage='process';jobProgress=0}}else if(jobStage==='process'){jobElapsed++;jobProgress=Math.min(100,jobProgress+10);if(jobFail&&jobProgress>=60){jobStage='error';stopJob();refreshAuditPanels()}else if(jobProgress===100){jobStage='done';auditSuccess++;if(auditPackage==='trial'){if(!auditFirst)auditFirst=Date.now();auditUsed=Math.min(3,auditUsed+1);}refreshAuditPanels();jobExpiry=Date.now()+600000;stopJob();jobTimer=setInterval(()=>{if(Date.now()>=jobExpiry){stopJob();jobView()}else if($('jobCountdown'))$('jobCountdown').textContent=jobTime(Math.ceil((jobExpiry-Date.now())/1000))},1000)}}jobView()},700)}
let observer,activeCompare=false;function audioState(){let a=$('bgm');a.volume=.2;let preview=$('preview');if(music&&!iosGuide.open&&!document.hidden&&(!preview||preview.paused||preview.muted)){if(a.paused)a.play().catch(()=>{})}else if(!a.paused)a.pause()}
function updateControl() {
  const button = $('toggleCompare');
  if (!button) return;
  button.textContent = playing ? 'Ⅱ' : '▶';
  button.setAttribute('aria-label', playing ? tr('Pause','Jeda') : tr('Play','Main'));
}

let comparisonVisibility;

function sync() {
  observer?.disconnect();
  activeCompare = false;
  const a = $('before'), b = $('after'), status = $('compareStatus');
  const frame = a.closest('.wipe'), range = frame.querySelector('input');
  let tick, elapsed = 0, last = 0, attempt = 0;
  function split(value) {
    frame.style.setProperty('--split', value + '%');
    range.value = Math.round(value);
  }
  function manual() {
    manualSplit = Number(range.value);
    split(manualSplit);
  }
  range.oninput = manual;
  function drag(event) {
    if (!range.hasPointerCapture(event.pointerId)) return;
    const rect = range.getBoundingClientRect();
    range.value = (event.clientX - rect.left) * 100 / rect.width;
    manual();
  }
  range.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    range.setPointerCapture(event.pointerId);
    drag(event);
  };
  range.onpointermove = drag;
  split(manualSplit ?? 50);
  updateControl();

  function animate(now) {
    if (!a.isConnected || !activeCompare || !playing || document.hidden) return;
    if (manualSplit === null) {
      if (last) elapsed += now - last;
      split(50 + 36 * Math.sin(elapsed * Math.PI / 4000));
      last = now;
    }
    if (b.readyState >= 2 && !b.seeking && Math.abs(b.currentTime - a.currentTime) > .09)
      b.currentTime = a.currentTime;
    tick = requestAnimationFrame(animate);
  }
  function pause() {
    attempt++;
    cancelAnimationFrame(tick);
    a.pause();
    b.pause();
  }
  function start() {
    if (!activeCompare || !playing || document.hidden) return;
    const id = ++attempt;
    status.textContent = '';
    Promise.all([a.play(), b.play()]).then(() => {
      if (attempt !== id || !a.isConnected) return;
      cancelAnimationFrame(tick);
      last = 0;
      tick = requestAnimationFrame(animate);
    }).catch(() => {
      if (attempt !== id || !a.isConnected) return;
      pause();
      playing = false;
      updateControl();
      status.textContent = tr('Tap Play to start playback.','Tekan Main untuk memainkan video.');
    });
  }
  function restart() {
    a.currentTime = b.currentTime = 0;
    start();
  }
  for (const video of [a,b]) {
    video.onloadedmetadata = () => {
      if (compareTime && a.readyState && b.readyState)
        a.currentTime = b.currentTime = compareTime % Math.min(a.duration,b.duration);
    };
    video.onended = restart;
    video.onerror = () => {
      if (!video.isConnected) return;
      pause();
      playing = false;
      updateControl();
      status.textContent = tr('Video playback unavailable on this browser.','Video tidak boleh dimainkan dalam browser ini.');
    };
  }
  comparisonVisibility = () => document.hidden ? pause() : start();
  $('toggleCompare').onclick = () => {
    manual();
    playing = !playing;
    updateControl();
    if (playing) start(); else pause();
  };
  $('restartCompare').onclick = () => {
    manual();
    playing = true;
    updateControl();
    restart();
  };
  observer = new IntersectionObserver(([entry]) => {
    if (!a.isConnected) return;
    activeCompare = entry.isIntersecting;
    if (activeCompare) start(); else pause();
  });
  observer.observe(frame);
}
function showFile(){let v=$('preview');if(!v||!file)return;const update=()=>{const el=$('fileMetadata');if(!el)return;el.hidden=false;el.innerHTML=[[tr('File Size','Saiz Fail'),(file.size/1000000).toFixed(2)+' MB'],[tr('Resolution','Resolusi'),meta?meta.w+' × '+meta.h:'—'],[tr('Duration','Tempoh'),meta?meta.d+'s':'—'],[tr('Format','Format'),file.name.split('.').pop().toUpperCase()]].map(([k,val])=>`<div><small>${k}</small><strong>${esc(val)}</strong></div>`).join('')};$('meta').textContent=file.name;update();document.querySelector('[data-action="remove"]').disabled=false;document.querySelector('[data-action="startJob"]').disabled=!canStart();if(sample)return;const current=file;const text=()=>`${current.name} · ${(current.size/1000000).toFixed(2)} MB${meta?` · ${meta.w}×${meta.h} · ${meta.d}s`:''} · ${tr('FPS / codec: backend verification required','FPS / codec: perlu pengesahan backend')}`;$('meta').textContent=current.name;v.hidden=false;$('uploadPanel').querySelector('.audit-upload').hidden=true;v.onloadedmetadata=()=>{if(file!==current||!v.isConnected)return;meta={w:v.videoWidth,h:v.videoHeight,d:Number.isFinite(v.duration)?v.duration.toFixed(1):'—'};$('meta').textContent=current.name;update()};v.onerror=()=>{if(v.isConnected)$('meta').textContent=text()+' · '+tr('Preview unsupported; file retained.','Preview tidak disokong; fail dikekalkan.')};v.onplay=()=>{playing=false;updateControl();$('before')?.pause();$('after')?.pause();audioState()};v.onpause=audioState;v.onended=audioState;v.src=url;document.querySelector('[data-action="remove"]').disabled=false;}
const contacts = [
  ['Joy', '601128122804'],
  ['Kyla', '601121956954'],
  ['Dini', '601121127124']
];

function contact(scroll = true) {
  const el = $('contact');
  if (!el) return;
  const whatsapp = page === 'ws';
  const title = whatsapp
    ? `${tr('Activate package', 'Aktifkan pakej')} · ${tr(...wsPackages[pkg].label)} · ${wsPrice(pkg)}`
    : tr('Purchase ', 'Beli ') + plan(pkg);
  const devices = ['iOS', 'Android'].map(d =>
    `<button type="button" data-action="cd:${d}" class="${contactDevice === d ? 'active' : ''}" aria-pressed="${contactDevice === d}">${d}</button>`
  ).join('');
  el.hidden = false;
  el.innerHTML = `<div class="row"><h2>${title}</h2>${btn('×', 'closeContact')}</div>
    ${whatsapp ? `<p>${pkg === 'Trial'
      ? tr('Contact an admin to activate your free trial.', 'Hubungi admin untuk mengaktifkan percubaan percuma.')
      : tr('Contact an admin to arrange manual payment and activation.', 'Hubungi admin untuk urusan bayaran dan pengaktifan secara manual.')}</p>
      <p>${tr('Select your device', 'Pilih peranti anda')}</p><div class="grid">${devices}</div>` : ''}
    <div>${contacts.map(([name, number], index) => {
      const message = whatsapp ? tr(
        `Hi ${name}, I'd like to activate the JERUNG WS HD ${wsPackages[pkg].label[0]} package (${wsPrice(pkg)}). My device is ${contactDevice}.`,
        `Hi ${name}, saya nak aktifkan pakej ${wsPackages[pkg].label[1]} JERUNG WS HD (${wsPrice(pkg)}). Peranti saya ialah ${contactDevice}.`
      ) : `Hi ${name}, saya nak beli package ${pkg} JERUNG TIKTOK HD.`;
      return `<div class="tile row"><div><strong>${name}</strong><br><small>${index ? tr('Assistant', 'Pembantu') : tr('Owner', 'Pemilik')}</small></div>
        ${whatsapp && !contactDevice ? '<button disabled>WhatsApp</button>'
          : `<a class="btn" target="_blank" rel="noopener noreferrer" href="https://wa.me/${number}?text=${encodeURIComponent(message)}">WhatsApp</a>`}</div>`;
    }).join('')}</div>`;
  if (scroll) el.scrollIntoView({behavior: 'smooth', block: 'start'});
}
function payment(scroll=false){let p=$('payment');p.hidden=false;p.innerHTML=`<div class="row"><h2>${plan(pay)} · RM${pay==='Monthly'?'19.90':'49.90'}</h2>${btn('×','closePay')}</div><img class="qr" src="assets/payment-qr.jpg" alt="DuitNow QR"><p class="center">MUHAMAD HUSNUL HAKIM</p><label>${tr('Full Name','Nama Penuh')}<input id="payName" value="${esc(paymentName)}" autocomplete="name"></label><label>${tr('Registered Email','Emel Berdaftar')}<input id="payEmail" value="${esc(paymentEmail)}" type="email" autocomplete="email"></label><label>${tr('Payment Receipt','Bukti Pembayaran')}<input id="receipt" type="file" accept="image/*"></label><p id="receiptName">${esc(paymentReceipt?.name||'')}</p><button disabled class="primary wide">${tr('Submit Payment','Hantar Pembayaran')}</button><p>${tr('Payment submission is unavailable. Do not make a payment from this development preview.','Penghantaran bayaran belum tersedia. Jangan buat pembayaran daripada preview pembangunan ini.')}</p>`;if(scroll)p.scrollIntoView({behavior:'smooth',block:'start'})}
function showPolicy(scroll=true){let p=$('policy');p.hidden=false;let scope=page==='ws'?'ws':'tt';p.innerHTML=`<div class="row"><h2>${policy==='terms'?tr('Terms & Conditions','Terma & Syarat'):policy==='privacy'?tr('Privacy Policy','Polisi Privasi'):tr('How It Works','Cara Penggunaan')}</h2>${btn('×','closePolicy')}</div>`+(window.POLICIES?.[scope]?.[policy]?.[lang]||unavailable());if(scroll)p.scrollIntoView({behavior:'smooth',block:'start'})}
function navigate(v){if(page==='tt'&&v!=='tt'&&jobStage!=='idle'){stopJob();jobStage='idle'}observer?.disconnect();comparisonVisibility=null;activeCompare=false;manualSplit=null;compareTime=0;playing=true;pkg='';pay='';policy='';page=v;render();window.scrollTo(0,0)}
document.addEventListener('input',e=>{let t=e.target;if(t.id==='auditReviewText'&&auditMode){auditText=t.value;document.querySelector('[data-action="auditSubmit"]').disabled=!auditStars||!auditText.trim()}if(t.id==='payName')paymentName=t.value;if(t.id==='payEmail')paymentEmail=t.value;if(t.id==='link')checkerLink=t.value});document.addEventListener('change',e=>{let t=e.target;if(t.id==='simulateError')jobFail=t.checked;if(t.id==='target')target=t.value;if(t.id==='receipt'){paymentReceipt=t.files[0]||null;$('receiptName').textContent=paymentReceipt?.name||''}if(t.id!=='videoFile')return;let f=t.files[0];if(!f)return;uploadError='';if(!/\.(mp4|mov)$/i.test(f.name)||!validSize(f.size,auditPackage)){uploadError=tr('Choose a non-empty MP4 or MOV up to ','Pilih MP4 atau MOV yang tidak kosong sehingga ')+auditLimit()+' MB.';$('meta').textContent=uploadError;t.value='';return}if(url)URL.revokeObjectURL(url);file=f;sample=false;meta=null;url=URL.createObjectURL(f);render()});
document.addEventListener('click',e=>{let b=e.target.closest('[data-action]');if(!b||b.disabled)return;let [a,v]=b.dataset.action.split(':');if(a==='auditPackage'&&auditMode&&auditAccount&&!auditBusy()&&['trial','monthly','lifetime'].includes(v)){auditPackage=v;if(v==='trial'&&['1440p','2160p'].includes(target))target='1080p';const r=auditReviews[v];auditStars=r?.stars||0;auditText=r?.text||'';auditEditing=!r;if(file&&!validSize(file.size,v)){resetJob(true)}else render()}else if(a==='auditReset'&&auditMode&&!auditBusy()){auditUsed=auditSuccess=auditFirst=auditStars=0;auditPackage='trial';target='1080p';auditText='';auditReviews={};auditEditing=true;resetJob(true)}else if(a==='auditStar'&&auditMode&&auditAccount&&auditSuccess>0){auditStars=Number(v);refreshAuditPanels()}else if(a==='auditSubmit'&&auditMode&&auditAccount&&auditSuccess>0&&auditStars>=1&&auditStars<=5&&auditText.trim()){auditReviews[auditPackage]={stars:auditStars,text:auditText.trim()};auditEditing=false;refreshAuditPanels()}else if(a==='auditEdit'&&auditMode&&auditAccount&&auditSuccess>0){auditEditing=true;refreshAuditPanels()}else if(a==='googleAudit'&&auditMode){auditAccount=true;render()}else if(a==='googleOut'&&auditMode){auditAccount=false;render()}else if(a==='sample'&&auditMode){sample=true;file={name:'Sample_Video.mp4',size:48200000};meta={w:1080,h:1920,d:32};render()}else if(a==='startJob')startJob();else if(a==='retryJob'){jobFail=false;startJob()}else if(a==='cancelJob')resetJob();else if(a==='resetJob')resetJob(true);else if(a==='demoDownload'){if($('jobNotice'))$('jobNotice').textContent=tr('Audit only — no processed file was generated.','Audit sahaja — tiada fail output dijana.')}else if(a==='go')navigate(v);else if(a==='device'){device=v;render()}else if(a==='method'){method=v;render()}else if(a==='contact'){pkg=v;contactDevice='';contact()}else if(a==='cd'){contactDevice=v;contact(false)}else if(a==='closeContact'){pkg='';$('contact').hidden=true}else if(a==='music'){music=!music;b.classList.toggle('on',music);b.setAttribute('aria-checked',String(music));b.nextElementSibling.textContent=music?'ON':'OFF';audioState()}else if(a==='tryTrial'){
  const entry = document.querySelector('.google-entry') || $('uploadPanel');
  entry.tabIndex = -1;
  entry.focus({preventScroll:true});
  entry.scrollIntoView({block:'center'});
}else if(a==='remove'){if(url)URL.revokeObjectURL(url);file=url=meta=null;sample=false;uploadError='';render()}else if(a==='pay'){pay=v;payment(true)}else if(a==='closePay'){pay='';$('payment').hidden=true}else if(a==='check'){let ok=false;try{let u=new URL(checkerLink);ok=u.protocol==='https:'&&!u.username&&!u.password&&(u.hostname==='tiktok.com'||u.hostname.endsWith('.tiktok.com'))&&u.pathname!=='/'}catch{}checkerStatus=ok?unavailable():tr('Enter a valid TikTok video URL.','Masukkan pautan video TikTok yang sah.');$('checkstatus').textContent=checkerStatus}else if(a==='policy'){if(v==='how'&&page==='ws')$('how').scrollIntoView({behavior:'smooth'});else{policy=v;showPolicy()}}else if(a==='closePolicy'){policy='';$('policy').hidden=true}});
$('back').onclick=()=>navigate(page==='checker'?'tt':'home');$('language').onclick=()=>{lang=lang==='en'?'bm':'en';uploadError='';checkerStatus='';render()};document.addEventListener('visibilitychange',()=>{comparisonVisibility?.();audioState()});
$('ocean').innerHTML=`<div class="ocean-rays"></div><div class="fish49"><svg class="v45swim" viewBox="0 0 210 125"><defs><linearGradient id="skin45" x2=".2" y2="1"><stop stop-color="#75bbdf"></stop><stop offset=".55" stop-color="#387fae"></stop><stop offset="1" stop-color="#205478"></stop></linearGradient></defs><g class="v45tail"><path d="M55 64 Q27 53 9 22 Q5 51 24 65 Q9 82 13 107 Q37 82 57 76Z" fill="#397ea8" stroke="#7ac8e8"></path></g><path d="M84 43 Q89 8 111 8 L125 44" fill="#3f88b4" stroke="#78c4e3"></path><path d="M42 66 Q72 30 126 37 Q173 37 195 65 Q201 77 179 87 Q115 110 43 76Z" fill="url(#skin45)" stroke="#86cce7"></path><path d="M51 75 Q120 81 150 68 Q181 61 195 69 Q194 87 160 92 Q96 108 51 75Z" fill="#b9d9e8"></path><path d="M109 72 Q109 102 81 113 Q79 91 88 76" fill="#397fa9" stroke="#72badb"></path><circle cx="164" cy="55" fill="#e5f5ff" r="9"></circle><circle cx="167" cy="55" fill="#071a2c" r="5"></circle><circle cx="169" cy="53" fill="white" r="2"></circle><path d="M160 75 Q174 85 187 72" fill="none" stroke="#16374d" stroke-linecap="round" stroke-width="2.5"></path><path d="M135 55l-3 12m-4-13l-3 12m-4-13l-3 12" stroke="#205478" stroke-width="2"></path></svg><svg class="v45front" viewBox="0 0 160 140"><path d="M65 34 Q66 5 81 6 L98 35" fill="#448db9"></path><path d="M45 78 Q14 76 5 104 Q29 113 53 94" fill="#438bb5"></path><g class="v45wave"><path d="M109 82 Q138 70 141 40 Q159 58 150 81 Q139 105 111 99" fill="#438bb5" stroke="#8dcce7"></path></g><ellipse cx="80" cy="76" fill="#539cc8" rx="49" ry="48" stroke="#8dd1ee"></ellipse><ellipse cx="80" cy="91" fill="#c4e2ee" rx="41" ry="30"></ellipse><path d="M43 66Q55 44 68 66M92 66Q105 44 117 66" fill="none" stroke="#102c43" stroke-linecap="round" stroke-width="5"></path><ellipse cx="46" cy="79" fill="#ff9eb8" rx="10" ry="5"></ellipse><ellipse cx="114" cy="79" fill="#ff9eb8" rx="10" ry="5"></ellipse><path d="M57 87Q80 95 103 87Q100 116 80 116Q60 116 57 87Z" fill="#203347"></path><path d="M60 89Q80 96 100 89L97 96Q80 101 63 96Z" fill="white"></path><ellipse cx="80" cy="108" fill="#ff9eb8" rx="11" ry="5"></ellipse><g class="spark49" fill="#fce5a0"><path d="M23 25L26 34L35 37L26 40L23 49L20 40L11 37L20 34Z"></path><path d="M135 9L138 18L147 21L138 24L135 33L132 24L123 21L132 18Z"></path></g></svg></div><div class="fish49 mini mini0"><svg class="v45swim" viewBox="0 0 210 125"><defs><linearGradient id="skinMini0" x2=".2" y2="1"><stop stop-color="#f8b4d6"></stop><stop offset=".55" stop-color="#c65c99"></stop><stop offset="1" stop-color="#813b69"></stop></linearGradient></defs><g class="v45tail"><path d="M55 64 Q27 53 9 22 Q5 51 24 65 Q9 82 13 107 Q37 82 57 76Z" fill="#c65c99" stroke="#7ac8e8"></path></g><path d="M84 43 Q89 8 111 8 L125 44" fill="#d879af" stroke="#78c4e3"></path><path d="M42 66 Q72 30 126 37 Q173 37 195 65 Q201 77 179 87 Q115 110 43 76Z" fill="url(#skinMini0)" stroke="#86cce7"></path><path d="M51 75 Q120 81 150 68 Q181 61 195 69 Q194 87 160 92 Q96 108 51 75Z" fill="#b9d9e8"></path><path d="M109 72 Q109 102 81 113 Q79 91 88 76" fill="#c65c99" stroke="#72badb"></path><circle cx="164" cy="55" fill="#e5f5ff" r="9"></circle><circle cx="167" cy="55" fill="#071a2c" r="5"></circle><circle cx="169" cy="53" fill="white" r="2"></circle><path d="M160 75 Q174 85 187 72" fill="none" stroke="#16374d" stroke-linecap="round" stroke-width="2.5"></path><path d="M135 55l-3 12m-4-13l-3 12m-4-13l-3 12" stroke="#813b69" stroke-width="2"></path></svg><svg class="v45front" viewBox="0 0 160 140"><path d="M65 34 Q66 5 81 6 L98 35" fill="#c65c99"></path><path d="M45 78 Q14 76 5 104 Q29 113 53 94" fill="#c65c99"></path><g class="v45wave"><path d="M109 82 Q138 70 141 40 Q159 58 150 81 Q139 105 111 99" fill="#c65c99" stroke="#8dcce7"></path></g><ellipse cx="80" cy="76" fill="#e79cc6" rx="49" ry="48" stroke="#8dd1ee"></ellipse><ellipse cx="80" cy="91" fill="#c4e2ee" rx="41" ry="30"></ellipse><path d="M43 66Q55 44 68 66M92 66Q105 44 117 66" fill="none" stroke="#102c43" stroke-linecap="round" stroke-width="5"></path><ellipse cx="46" cy="79" fill="#ff9eb8" rx="10" ry="5"></ellipse><ellipse cx="114" cy="79" fill="#ff9eb8" rx="10" ry="5"></ellipse><path d="M57 87Q80 95 103 87Q100 116 80 116Q60 116 57 87Z" fill="#203347"></path><path d="M60 89Q80 96 100 89L97 96Q80 101 63 96Z" fill="white"></path><ellipse cx="80" cy="108" fill="#ff9eb8" rx="11" ry="5"></ellipse><g class="spark49" fill="#fce5a0"><path d="M23 25L26 34L35 37L26 40L23 49L20 40L11 37L20 34Z"></path><path d="M135 9L138 18L147 21L138 24L135 33L132 24L123 21L132 18Z"></path></g></svg><span class="mini-label">DINI</span></div><div class="fish49 mini mini1"><svg class="v45swim" viewBox="0 0 210 125"><defs><linearGradient id="skinMini1" x2=".2" y2="1"><stop stop-color="#f8b4d6"></stop><stop offset=".55" stop-color="#c65c99"></stop><stop offset="1" stop-color="#813b69"></stop></linearGradient></defs><g class="v45tail"><path d="M55 64 Q27 53 9 22 Q5 51 24 65 Q9 82 13 107 Q37 82 57 76Z" fill="#c65c99" stroke="#7ac8e8"></path></g><path d="M84 43 Q89 8 111 8 L125 44" fill="#d879af" stroke="#78c4e3"></path><path d="M42 66 Q72 30 126 37 Q173 37 195 65 Q201 77 179 87 Q115 110 43 76Z" fill="url(#skinMini1)" stroke="#86cce7"></path><path d="M51 75 Q120 81 150 68 Q181 61 195 69 Q194 87 160 92 Q96 108 51 75Z" fill="#b9d9e8"></path><path d="M109 72 Q109 102 81 113 Q79 91 88 76" fill="#c65c99" stroke="#72badb"></path><circle cx="164" cy="55" fill="#e5f5ff" r="9"></circle><circle cx="167" cy="55" fill="#071a2c" r="5"></circle><circle cx="169" cy="53" fill="white" r="2"></circle><path d="M160 75 Q174 85 187 72" fill="none" stroke="#16374d" stroke-linecap="round" stroke-width="2.5"></path><path d="M135 55l-3 12m-4-13l-3 12m-4-13l-3 12" stroke="#813b69" stroke-width="2"></path></svg><svg class="v45front" viewBox="0 0 160 140"><path d="M65 34 Q66 5 81 6 L98 35" fill="#c65c99"></path><path d="M45 78 Q14 76 5 104 Q29 113 53 94" fill="#c65c99"></path><g class="v45wave"><path d="M109 82 Q138 70 141 40 Q159 58 150 81 Q139 105 111 99" fill="#c65c99" stroke="#8dcce7"></path></g><ellipse cx="80" cy="76" fill="#e79cc6" rx="49" ry="48" stroke="#8dd1ee"></ellipse><ellipse cx="80" cy="91" fill="#c4e2ee" rx="41" ry="30"></ellipse><path d="M43 66Q55 44 68 66M92 66Q105 44 117 66" fill="none" stroke="#102c43" stroke-linecap="round" stroke-width="5"></path><ellipse cx="46" cy="79" fill="#ff9eb8" rx="10" ry="5"></ellipse><ellipse cx="114" cy="79" fill="#ff9eb8" rx="10" ry="5"></ellipse><path d="M57 87Q80 95 103 87Q100 116 80 116Q60 116 57 87Z" fill="#203347"></path><path d="M60 89Q80 96 100 89L97 96Q80 101 63 96Z" fill="white"></path><ellipse cx="80" cy="108" fill="#ff9eb8" rx="11" ry="5"></ellipse><g class="spark49" fill="#fce5a0"><path d="M23 25L26 34L35 37L26 40L23 49L20 40L11 37L20 34Z"></path><path d="M135 9L138 18L147 21L138 24L135 33L132 24L123 21L132 18Z"></path></g></svg><span class="mini-label">KYLA</span></div>`+Array.from({length:36},(_,i)=>`<i class="bubble" style="left:${i*37%100}%;width:${5+i%13}px;height:${5+i%13}px;animation-delay:-${i%12}s;animation-duration:${9+i%10}s"></i>`).join('');
window.addEventListener('whatsapp-review-link', () => navigate('ws'));
const reviewReturn = sessionStorage.getItem('review-login-return');
sessionStorage.removeItem('review-login-return');
if (jerungReviews.hasWhatsAppToken) navigate('ws');
else if (reviewReturn === 'admin') location.replace('/joyniky/?reviews');
else if (reviewReturn === 'tt') navigate('tt');
else render();
