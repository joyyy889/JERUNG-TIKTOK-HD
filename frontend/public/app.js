const $=id=>document.getElementById(id),app=$('app');
let auditAccount=false,auditUsed=0,auditPackage='trial',auditSuccess=0,auditFirst=0,auditStars=0,auditText='',auditEditing=true,auditReviews={};
const auditTag=(p=auditPackage)=>({trial:'Trial User',monthly:'Monthly User',lifetime:'Lifetime User'}[p]);
function refreshTrial(){if(auditFirst&&Date.now()-auditFirst>=86400000){auditUsed=0;auditFirst=0;}}
let lang='en',page='home',device='iOS',method='jerung',codecMode='original',file=null,url=null,pkg='',contactDevice='',music=false,pay='',target='1080p',paymentName='',paymentPhone='',paymentReceipt=null,checkerLink='',policy='',playing=true,compareTime=0,meta=null,uploadError='',checkerStatus='';
const tr=(en,bm)=>lang==='bm'?bm:en,esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),btn=(label,action,cls='',disabled=false)=>`<button type="button" class="${cls}" data-action="${action}" ${disabled?'disabled':''}>${label}</button>`,sec=(title,body,id='')=>`<section ${id?`id="${id}"`:''}><h2>${title}</h2>${body}</section>`,unavailable=()=>tr('Service not connected yet.','Servis belum disambungkan.'),plan=p=>({Trial:tr('Free Trial','Percubaan Percuma'),Monthly:tr('Monthly','Bulanan'),Lifetime:'Lifetime'}[p]||p);
const limits={trial:50,monthly:300,lifetime:1000};function validSize(bytes,p){return Number.isFinite(bytes)&&bytes>0&&bytes<=limits[p]*1000000}
const logo='<img class="logo" src="assets/logo.jpg" alt="JERUNG HD">';
let manualSplit = null;

function browserNotice(){
  const kind=detectInAppBrowser(navigator.userAgent, {
    standalone:navigator.standalone===true || matchMedia('(display-mode: standalone)').matches,
    maxTouchPoints:navigator.maxTouchPoints
  });
  const brand=app.querySelector('.premium-brand');
  app.classList.toggle('has-browser-notice',Boolean(kind && brand));
  if(!kind || !brand)return;
  const browserLabel=kind==='tiktok'?'TikTok In-App Browser.':tr('an in-app browser.','browser dalam aplikasi.');
  const instruction=kind==='tiktok'?tr('Tap ••• → Open in browser','Tekan ••• → Open in browser'):tr('Open in your browser or copy the link below','Buka melalui browser pilihan atau salin link di bawah');
  const link=new URL('/', 'https://jerunghd.com');
  if(page!=='home')link.searchParams.set('page',page);
  const ref=new URLSearchParams(location.search).get('ref');
  if(ref)link.searchParams.set('ref',ref);
  const notice=document.createElement('aside');
  notice.className='smart-browser-notice';
  notice.setAttribute('aria-label',tr('IMPORTANT NOTICE','NOTIS PENTING'));
  notice.innerHTML=`<strong class="browser-notice-title"><span aria-hidden="true" class="browser-notice-icon">⚠</span><span>${tr('IMPORTANT NOTICE','NOTIS PENTING')}</span></strong><p>${tr(kind==='tiktok'?'You are currently in the':'You are currently in','Korang sedang berada dalam')} <b>${browserLabel}</b> ${tr('Open the official website using your','Buka website rasmi melalui')} <b>${tr('preferred browser','browser pilihan korang')}</b> ${tr('for full access.','untuk akses penuh.')}</p><div class="browser-notice-instruction">${instruction}</div><div class="browser-notice-copy"><span>${esc(link.host)}</span><button type="button">${tr('Copy Link','Salin Link')}</button></div><small role="status" class="browser-notice-status"></small>`;
  brand.after(notice);
  const button=notice.querySelector('button'),status=notice.querySelector('[role=status]');
  button.addEventListener('click',async()=>{
    let copied=false;
    try{await navigator.clipboard.writeText(link.href);copied=true;}catch{
      const field=document.createElement('textarea');field.value=link.href;field.readOnly=true;field.style.cssText='position:fixed;left:0;top:0;opacity:0';document.body.append(field);
      try{field.select();field.setSelectionRange(0,field.value.length);copied=document.execCommand('copy');}catch{}finally{field.remove();}
    }
    if(copied){button.textContent=tr('✓ Copied!','✓ Disalin!');status.textContent='';setTimeout(()=>{button.textContent=tr('Copy Link','Salin Link');},2000);}
    else{status.textContent=tr('Copy manually: ','Salin secara manual: ')+link.href;}
  });
}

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
  const hint = localEnabled() ? (method==='jerung' ? tr('Choose Original to preserve the video, or Optimized to convert compatible AVC to HEVC.','Pilih Original untuk kekalkan video, atau Optimized untuk tukar AVC serasi ke HEVC.') : tr('Convert supported SDR or HLG to HDR; existing PQ is preserved.','Tukar SDR atau HLG yang disokong ke HDR; PQ asal dikekalkan.')) : method === 'jerung'
    ? tr('H.264/HEVC videos, including supported HDR videos, are stream-copied without re-encoding.',
         'Strim video H.264/HEVC, termasuk video HDR yang disokong, disalin tanpa pengekodan semula.')
    : tr('Convert SDR to HDR and automatically enhance existing HDR videos.',
         'Tukar SDR kepada HDR dan tingkatkan kualiti video HDR sedia ada secara automatik.');
  return `<small class="method-hint">${hint}</small>`;
}

function tiktokCards() {
  return `<div class="tt-links">
    <section>
      <div class="tt-resource">
        <div class="tt-poster" aria-hidden="true"><img src="assets/tt-guide.jpg" alt="" width="144" height="256" loading="lazy"><i></i></div>
        <div><h3>${tr('Watch Tutorial','Tonton Tutorial')}</h3>
          <p>${tr('How to use JERUNG HD, step by step','step by step cara guna JERUNG HD')}</p>
          <small>${tr('Coming Soon','Akan Datang')}</small>
        </div>
      </div>
    </section>
    <section>
      <a class="tt-resource" href="https://www.tiktok.com/@jerunghd" target="_blank" rel="noopener noreferrer">
        <svg aria-hidden="true" class="tt-brand" height="32" viewBox="0 0 32 32" width="32"><rect fill="#050609" height="32" rx="8" width="32"></rect><g fill="none" stroke-width="3.5"><path d="M18 5v17a5 5 0 1 1-5-5M18 5q1 7 9 8" stroke="#25f4ee" transform="translate(-1 1)"></path><path d="M18 5v17a5 5 0 1 1-5-5M18 5q1 7 9 8" stroke="#fe2c55" transform="translate(1 -1)"></path><path d="M18 5v17a5 5 0 1 1-5-5M18 5q1 7 9 8" stroke="white"></path></g></svg>
        <div><h3>${tr('Business TikTok','TikTok Bisnes')}</h3>
          <p>${tr('Results with JERUNG HD on TT and WS','hasil guna JERUNG HD di TT dan WS')}</p>
          <small>@jerunghd</small>
        </div>
        <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 19 19 5M6 5h13v13"/></svg>
      </a>
    </section>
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
  iosVideo.src = android ? 'assets/JERUNG_HD_Tutorial_Android_v3_Web.mp4' : 'assets/jerung-ios.mp4';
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


const trialRules = $('ws-trial-rules');
// Official group invitation shared by BOT 1; the bot still verifies membership.
const wsOfficialGroup = 'https://chat.whatsapp.com/JVcWdLt2meMFYaLkqNhHyg?s=cl&p=i&iam=2';
let trialTutorialReturn = false;
function trialReturnButton() {
  return trialTutorialReturn ? btn(tr('Back to Free Trial rules','Kembali ke peraturan Free Trial'),'trialRules','trial-return wide') : '';
}
function openTrialRules(trigger) {
  if (page !== 'ws' || trialRules.open || iosGuide.open) return;
  pkg = ''; contactDevice = '';
  $('contact').hidden = true;
  trialRules.innerHTML = `<div class="trial-rules-head">
    <h2 id="ws-trial-rules-title" tabindex="-1" autofocus>${tr('Before you start','Sebelum anda mula')}</h2>
    <button type="button" class="trial-rules-close" data-trial-close aria-label="${tr('Close rules','Tutup peraturan')}">×</button>
  </div>
  <ol class="trial-rules-list">
    <li><h3>${tr('Join our official group','Sertai group rasmi kami')}</h3>
      <p>${tr('You must be a member of our official WhatsApp group to use the free trial.','Anda wajib berada dalam group WhatsApp rasmi untuk menggunakan Free Trial.')}</p>
      <a class="trial-group-link" href="${esc(wsOfficialGroup)}" target="_blank" rel="noopener noreferrer">${tr('Join Official Group','Sertai Group Rasmi')}</a>
    </li>
    <li><h3>${tr('Read the group description','Baca description group')}</h3>
      <p>${tr('Read all instructions carefully.','Baca semua arahan dengan teliti.')}</p>
      <p class="trial-bot-note">${tr('The bot’s WhatsApp number is in the group description.','Nombor WhatsApp bot ada dalam description group.')}</p>
    </li>
    <li><h3>${tr('Watch the video tutorial','Tonton video tutorial')}</h3>
      <p>${tr('Watching the tutorial is mandatory before using the bot.','Wajib tonton video tutorial sebelum menggunakan bot.')}</p>
      <button type="button" class="trial-tutorial-link" data-trial-tutorial>${tr('Watch Video Tutorial','Tonton Video Tutorial')}</button>
    </li>
    <li><h3>${tr('Need help?','Perlukan bantuan?')}</h3>
      <p>${tr('For any questions, contact an admin in the official WhatsApp group.','Sebarang pertanyaan, hubungi admin dalam group WhatsApp rasmi.')}</p>
    </li>
  </ol>
  <label class="trial-rules-agreement"><input type="checkbox" id="ws-trial-agreement">
    <span>${tr('I have joined the group, read the description and watched the tutorial.','Saya sudah sertai group, baca description dan tonton tutorial.')}</span>
  </label>
  <button type="button" class="trial-rules-continue" data-trial-continue disabled>${tr('Continue to Free Trial','Teruskan ke Free Trial')}</button>`;
  trigger?.focus({preventScroll:true});
  trialRules.showModal();
  trialRules.scrollTop = 0;
  $('ws-trial-rules-title').focus({preventScroll:true});
}
trialRules.addEventListener('change', event => {
  if (event.target.id === 'ws-trial-agreement') {
    trialRules.querySelector('[data-trial-continue]').disabled = !event.target.checked;
  }
});
trialRules.addEventListener('click', event => {
  if (event.target.closest('[data-trial-close]')) { trialRules.close(); return; }
  if (event.target.closest('[data-trial-tutorial]')) {
    trialRules.close();
    if (page !== 'ws') return;
    trialTutorialReturn = true;
    const howSection = $('how');
    if (!howSection.querySelector('.trial-return')) howSection.insertAdjacentHTML('beforeend', trialReturnButton());
    const heading = howSection.querySelector('h2');
    heading.tabIndex = -1;
    heading.focus({preventScroll:true});
    howSection.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'});
    return;
  }
  const next = event.target.closest('[data-trial-continue]');
  if (!next || next.disabled || page !== 'ws' || !$('ws-trial-agreement').checked) return;
  trialRules.close();
  trialTutorialReturn = false;
  $('how')?.querySelector('.trial-return')?.remove();
  pkg = 'Trial'; contactDevice = '';
  contact();
  const heading = $('contact').querySelector('h2');
  heading.tabIndex = -1;
  heading.focus({preventScroll:true});
});
window.addEventListener('pagehide', () => trialRules.close());

function how() {
  const android = device === 'Android';
  const steps = android ? [
    tr('Open the JERUNG HD chat.', 'Buka chat JERUNG HD.'),
    tr('Send the video as a Document.', 'Hantar video sebagai Dokumen.'),
    tr('Make sure Media Auto-Download is turned off.', 'Pastikan Media Auto-Download dimatikan.'),
    tr('Wait for the video from the bot.', 'Tunggu video daripada bot.'),
    tr('Start downloading, then tap Cancel after a small portion downloads.', 'Download sedikit, kemudian tekan Cancel.'),
    tr('Press and hold the video, then select Forward → My Status.', 'Tekan dan tahan video, pilih Forward → My Status.'),
    tr('Add a caption if you like, then send.', 'Tambah caption jika mahu dan hantar.')
  ] : [
    tr('Open JERUNG HD on WhatsApp.', 'Buka JERUNG HD di WhatsApp.'),
    tr('Send video as Document.', 'Hantar video sebagai Dokumen.'),
    tr('Wait for processing to complete.', 'Tunggu pemprosesan selesai.'),
    tr('Forward directly to WhatsApp Status.', 'Forward terus ke WhatsApp Status.'),
    tr('Add a caption and post.', 'Masukkan caption dan post.')
  ];
  const packageLimits = Object.values(wsPackages)
    .map(({label, max}) => `${tr(...label)} ${max} MB`).join(' · ');
  return sec(tr('How It Works', 'Cara Penggunaan'), `
    <div class="grid">${btn('iOS','device:iOS',device==='iOS'?'active':'')}${btn('Android','device:Android',device==='Android'?'active':'')}</div>
    <ol>${steps.map(step => `<li>${step}</li>`).join('')}</ol>
    ${android ? `<p><strong>${tr('Videos over 100 MB','Video melebihi 100 MB')}</strong> · ${tr(
      'For smoother playback for viewers, we recommend using WhatsApp Web to forward the video directly to My Status.',
      'Untuk tontonan yang lebih lancar, kami syorkan anda menggunakan WhatsApp Web untuk forward video terus ke My Status.'
    )}</p>` : ''}
    <div class="tile">${tr('Do not save to Gallery, re-edit, add music or mention/tag people.','Jangan simpan ke Galeri, edit semula, tambah lagu atau mention/tag individu.')}${android?'<br>'+tr('Do not complete the download.','Jangan muat turun sehingga habis.'):''}</div>
    <button type="button" id="watch-${device.toLowerCase()}" class="btn wide" aria-haspopup="dialog" aria-controls="ios-guide">${tr('Watch Tutorial','Tonton Tutorial')}</button>
    ${trialReturnButton()}
    <p class="ws-guide-limits muted">${tr('Package limits per video', 'Had setiap video mengikut pakej')} · ${packageLimits}</p>
  `, 'how');
}

function wsPlans() {
  const descriptions = {
    Trial: ['Experience JERUNG HD for yourself.', 'Cuba sendiri kualiti JERUNG HD.'],
    Weekly: ['A week of HD status uploads.', 'Akses HD untuk seminggu.'],
    Monthly: ['For your everyday status uploads.', 'Untuk korang yang aktif upload status.'],
    Lifetime: ['Pay once, enjoy HD for life.', 'Bayar sekali, nikmati HD selamanya.']
  };
  const features = (key) => {
    const {max} = wsPackages[key];
    const trial = key === 'Trial';
    const list = [
      ['HD Video Processing', 'Pemprosesan Video HD'],
      [`${max} MB/video`, `${max} MB/video`],
      trial ? ['3 successful videos · no automatic reset', '3 video berjaya · tiada reset automatik'] : ['Unlimited usage', 'Penggunaan tanpa had'],
      ['Auto Split 90s', 'Auto Split 90s']
    ];
    if (!trial) list.push(['HD Image Processing', 'Pemprosesan Gambar HD']);
    if (key === 'Lifetime') list.push(['TikTok Video Downloader', 'TikTok Video Downloader']);
    return points(list.map(item => item[0]), list.map(item => item[1]));
  };
  const paid = ['Weekly', 'Monthly', 'Lifetime'].map(key => {
    const {label, duration} = wsPackages[key];
    const lifetime = key === 'Lifetime';
    return `<article class="membership-card ws-plan-card${lifetime ? ' ws-lifetime neon-plan neon-gold' : key==='Weekly'?' neon-plan neon-mint':' neon-plan neon-cyan'}" data-ws-plan="${key}">
      <h3>${tr(...label)}</h3>
      ${lifetime ? `<span class="ws-best-value">${tr('BEST VALUE', 'PALING BERBALOI')}</span>` : ''}
      <p class="ws-plan-description">${tr(...descriptions[key])}</p>
      <div class="ws-plan-price"><div class="price">${wsPrice(key)}</div>
      <div class="ws-plan-duration">${tr(...duration)}</div></div>
      ${features(key)}
      ${btn(tr('Choose', 'Pilih') + ' ' + tr(...label), 'contact:' + key, 'primary wide')}
    </article>`;
  }).join('');
  const trial = wsPackages.Trial;
  return sec(tr('CHOOSE YOUR PACKAGE', 'PILIH PAKEJ ANDA'), `<div class="ws-package-grid">
    ${paid}
    <article class="tile ws-trial neon-plan neon-trial" data-ws-plan="Trial">
      <div class="ws-trial-copy"><h3>${tr(...trial.label)} · ${wsPrice('Trial')}</h3>
      <p class="ws-plan-description">${tr(...descriptions.Trial)}</p>
      ${features('Trial')}</div>
      ${btn(tr('Try Now', 'Cuba Sekarang'), 'contact:Trial')}
    </article>
  </div>`, 'ws-packages');
}
function points(en,bm){return `<ul class="feature-list">${(lang==='bm'?bm:en).map(t=>`<li>${t}</li>`).join('')}</ul>`}
function butterflyDefs(id){return `<defs><linearGradient id="${id}-pink" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#fbcfe8"/><stop offset="100%" stop-color="#ec4899"/></linearGradient></defs>`}
function butterfly(id,cls,anchor,index,angle,scale){return `<g class="headline-butterfly" data-anchor="${anchor}" data-letter="${index}" data-angle="${angle}" data-scale="${scale}" visibility="hidden"><g class="${cls}"><path d="M0 0C-17 -24 -28 -13 -15 2Q-22 17 -7 13L0 0M0 0C17 -24 28 -13 15 2Q22 17 7 13L0 0" fill="url(#${id}-pink)" stroke="#f9a8d4" stroke-width=".7"/><path d="M0 0L-14 -11M0 0L14 -11M0 0L-12 9M0 0L12 9" stroke="white" fill="none" opacity=".35"/><circle cx="-12" cy="-7" r="2.5" fill="white" opacity=".5"/><circle cx="12" cy="-7" r="2.5" fill="white" opacity=".5"/></g><ellipse cy="1" rx="1.6" ry="9" fill="#be185d"/><path d="M0 -7L-5 -15M0 -7L5 -15" stroke="#f9a8d4" fill="none"/></g>`}
function positionHeadlineButterflies(){document.querySelectorAll('.headline-butterfly').forEach(b=>{const t=b.ownerSVGElement.querySelector('[data-word="'+b.dataset.anchor+'"]');if(!t)return;try{const i=Math.min(Number(b.dataset.letter),t.getNumberOfChars()-1);const q=t.getExtentOfChar(i);b.setAttribute('transform',`translate(${q.x+q.width*.5} ${q.y+q.height*.18}) rotate(${b.dataset.angle}) scale(${b.dataset.scale})`);b.setAttribute('visibility','visible')}catch(e){}})}
function headline(){return `<div class="editorial-hero" role="heading" aria-level="2" aria-label="${tr('Upload video up to 4K without losing quality','Upload video sehingga 4K tanpa pecah')}"><svg viewBox="0 -10 340 185" aria-hidden="true">${butterflyDefs('ttbf')}<text data-word="upload" x="15" y="46" fill="#fff" font-size="35" font-weight="900" letter-spacing="-1.8">UPLOAD VIDEO</text><text x="27" y="76" fill="#a9bfce" font-size="19" font-weight="700" letter-spacing="5">${tr('UP TO','SEHINGGA')}</text><text x="15" y="155" fill="#38c8f4" font-size="96" font-weight="900" letter-spacing="-7" font-style="italic">4K</text><text x="166" y="115" fill="#fff" font-size="${lang==='bm'?30:25}" font-weight="900" font-style="italic">${tr('WITHOUT','TANPA')}</text><text data-word="end" x="174" y="151" fill="#fff" font-size="${lang==='bm'?38:24}" font-weight="900" font-style="italic" letter-spacing="-1">${tr('QUALITY LOSS','PECAH')}</text><path d="M174 163H310M240 20H310M265 28H310" stroke="#38c8f4" stroke-width="2"/>${butterfly('ttbf','bf-tt-one','upload',5,24,.58)}${butterfly('ttbf','bf-tt-two','end',0,-30,.52)}</svg></div>`}
function wsHeadline(){return `<div class="editorial-hero ws-editorial" role="heading" aria-level="2" aria-label="${tr('Upload HD status without quality loss','Upload status HD tanpa pecah')}"><svg viewBox="0 -8 340 205" aria-hidden="true">${butterflyDefs('wsbf')}<defs><linearGradient id="ws-hd-green" x1="0" y1="0" x2=".8" y2="1"><stop stop-color="#a7f3d0"/><stop offset="100%" stop-color="#16a34a"/></linearGradient></defs><text data-word="upload" x="25" y="35" font-size="20" font-weight="750" letter-spacing="8" fill="#a3c2b5">UPLOAD</text><text x="15" y="94" font-size="58" font-weight="900" letter-spacing="-3" fill="#fff">STATUS</text><path fill="url(#ws-hd-green)" fill-rule="evenodd" d="M41 102H57L49 130H77L85 102H101L81 174H65L73 145H45L37 174H21ZM108 102H132C155 102 166 116 160 139C154 162 138 174 112 174H88L108 102ZM120 117L108 159H116C131 159 140 151 144 137C148 123 142 117 128 117Z"/><text data-word="without" x="181" y="131" font-size="${lang==='bm'?32:25}" font-weight="900" font-style="italic" fill="#fff">${tr('WITHOUT','TANPA')}</text><text x="181" y="165" font-size="${lang==='bm'?36:21}" font-weight="900" font-style="italic" fill="#fff">${tr('QUALITY LOSS','PECAH')}</text><path d="M181 178H309" stroke="#4ade80" stroke-width="3"/><path d="M258 23H310M278 31H310" stroke="#4ade80" stroke-width="2" opacity=".7"/>${butterfly('wsbf','bf-ws-one','upload',1,18,.58)}${butterfly('wsbf','bf-ws-two','without',0,-25,.55)}</svg></div>`}

const googleIcon=`<svg viewBox="0 0 48 48" width="22" height="22" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5Z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6C44.4 38.04 46.98 31.91 46.98 24.55Z"/><path fill="#FBBC05" d="M10.53 28.59A14.44 14.44 0 0 1 9.75 24c0-1.59.27-3.13.78-4.59l-7.98-6.19A23.86 23.86 0 0 0 0 24c0 3.88.93 7.54 2.55 10.78Z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.91-5.8l-7.73-6c-2.15 1.45-4.92 2.3-8.18 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.65 48 24 48Z"/></svg>`;
function auditReview(){const eligible=auditAccount&&auditSuccess>0;const rows=Object.entries(auditReviews);const avg=rows.length?(rows.reduce((a,[,r])=>a+r.stars,0)/rows.length).toFixed(1):'—';return sec(tr('Rating & Review','Penilaian & Ulasan'),`<div class="center"><div class="price">${avg} / 5</div><small>${rows.length} ${tr('audit reviews','ulasan audit')}</small></div><div class="tile"><small class="audit-label">${tr('AUDIT ONLY · Simulated reviews','AUDIT SAHAJA · Ulasan simulasi')}</small>${eligible?`<p class="audit-cyan">✓ ${tr('Eligible to review','Layak memberikan ulasan')}</p><strong>Joy (${auditTag()})</strong>${auditEditing?`<div class="audit-rating">${[1,2,3,4,5].map(n=>btn(n<=auditStars?'★':'☆','auditStar:'+n,n<=auditStars?'selected':'')).join('')}</div><label>${tr('Your review','Ulasan anda')}<textarea id="auditReviewText" maxlength="1000" rows="3">${esc(auditText)}</textarea></label>${btn(tr('Submit Review','Hantar Ulasan'),'auditSubmit','primary wide',!auditStars||!auditText.trim())}`:`<p>✓ ${tr('Review submitted successfully','Ulasan berjaya dihantar')}</p>${btn(tr('Edit Review','Edit Ulasan'),'auditEdit','wide')}`}`:`<p>🔒 ${tr('Sign in and complete at least one successful processing to review.','Log masuk dan lengkapkan sekurang-kurangnya satu pemprosesan berjaya untuk mengulas.')}</p>`}</div>${rows.map(([p,r])=>`<div class="tile audit-review-card"><strong>Joy <small>(${auditTag(p)})</small></strong><div class="stars">${'★'.repeat(r.stars)+'☆'.repeat(5-r.stars)}</div><p>${esc(r.text)}</p><small>${tr('Verified · Audit simulation','Disahkan · Simulasi audit')}</small></div>`).join('')}`,'auditReviewPanel')}
function refreshAuditPanels(){if(page!=='tt')return;const a=$('auditAccountPanel'),r=$('auditReviewPanel');if(a)a.outerHTML=account();if(r)r.outerHTML=auditReview();}
function account(){refreshTrial();if(!auditAccount)return `<div class="google-entry">${btn(googleIcon+tr('Sign in with Google','Log masuk dengan Google'),'googleAudit','google-button',!auditMode)}<small>${tr('3 free trials for new users · Max 50 MB','3 percubaan percuma untuk pengguna baharu · Maks 50 MB')}</small>${auditMode?`<small>${tr('Audit only — simulated sign-in','Audit sahaja — simulasi log masuk')}</small>`:''}</div>`;return `<section class="account-card" id="auditAccountPanel"><div class="row"><div class="account-avatar">J</div><div class="account-name"><strong>Joy</strong><small>example@gmail.com · ${auditTag()}</small></div>${btn('↪','googleOut','',auditBusy())}</div><hr><small class="audit-label">Audit Package Switcher</small><div class="audit-package-switch">${['trial','monthly','lifetime'].map(p=>btn(p[0].toUpperCase()+p.slice(1),'auditPackage:'+p,p===auditPackage?'active':'',auditBusy())).join('')}</div><div id="auditUsage">${usageView(auditUsage())}</div>${btn(tr('Reset Audit','Reset Audit'),'auditReset','wide',auditBusy())}</section>`}
const methodIcons={jerung:'🦈',hdr:'<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="4"/><path d="M12 1v4m0 14v4M1 12h4m14 0h4M4 4l3 3m10 10 3 3M4 20l3-3M17 7l3-3"/></svg>',resolution:'<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 11V8h3m2 8h3v-3M8 8l8 8"/></svg>'};
function plans(){return sec(tr('Choose Your Package','Pilih Pakej'),`<div class="grid packages">
  <article class="membership-card trial">
    <h3>${tr('Free Trial','Percubaan Percuma')}</h3>
    <strong class="trial-limit">${tr('3x free each day','3x percuma setiap hari')}</strong>
    <ul class="feature-list">
      <li>${limits.trial} MB/video</li>
      <li>${tr('Max 1080p','Maksimum 1080p')}</li>
      <li>${tr('3 uses per day','3 kali setiap hari')}</li>
      <li>${tr('Resets after 24 hours','Reset selepas 24 jam')}</li>
    </ul>
    ${btn(tr('Try Now','Cuba Sekarang'),'tryTrial','primary wide')}
  </article>
  ${[['Monthly','29.90','19.90','300 MB'],['Lifetime','89.90','49.90','1 GB']].map(([p,o,n,l])=>`<div class="membership-card neon-plan ${p==='Lifetime'?'lifetime neon-gold':'neon-cyan'}"><h3>${plan(p)}</h3><s>RM${o}</s><div class="price">RM${n}</div><ul class="feature-list"><li>${l}/video</li><li>${tr('Unlimited processing','Pemprosesan tanpa had')}</li><li>${tr('All resolutions & FPS','Semua resolusi & FPS')}</li><li>${tr('All processing methods','Semua kaedah pemprosesan')}</li><li>${p==='Lifetime'?tr('One payment, lifetime access','Bayar sekali, akses lifetime'):tr('Full access for 30 days','Akses penuh 30 hari')}</li></ul>${btn(tr('Buy ','Beli ')+plan(p),'pay:'+p,'primary wide')}</div>`).join('')}</div>`)+`<section id="payment" ${pay?'':'hidden'}></section>`}
function render(){const old=$('before');if(old){compareTime=old.currentTime||0;old.pause();$('after')?.pause()}$('preview')?.pause();document.documentElement.lang=lang;document.body.dataset.page=page;document.documentElement.style.setProperty('--accent',page==='ws'?'#65efbc':page==='checker'?'#38bdf8':'#4de6ff');$('back').hidden=page==='home';$('language').textContent=lang==='en'?'EN / BM':'BM / EN';let title=page==='ws'?'JERUNG WS HD':page==='home'?'JERUNG HD':'JERUNG TIKTOK HD';let html=`<div class="premium-brand">${logo}<div><h1>${title}</h1><div class="tag">PRESERVE UR QUALITY</div></div></div><div class="music-row"><span>${tr('Music','Muzik')}</span><button class="music-switch ${music?'on':''}" role="switch" aria-checked="${music}" aria-label="Music" data-action="music"><i></i></button><small>${music?'ON':'OFF'}</small></div>`;
if(page==='home')html+=`<div class="original-home"><div class="jh-hero"><div class="jh-kicker">${tr('PREMIUM VIDEO PROCESSING','PEMPROSESAN VIDEO PREMIUM')}</div><h1>${tr('Share in HD.','Kongsi dalam HD.')}</h1><p>${tr('','')}</p><p>${tr('','')}</p></div><div class="jh-card jh-green"><h2><svg height="32" viewBox="0 0 32 32" width="32"><rect fill="#25d366" height="32" rx="8" width="32"></rect><path d="M7 24l1.4-5A10 10 0 1 1 13 25z" fill="none" stroke="white" stroke-width="1.8"></path><path d="M11 9c-2 0-3 2-2 5 2 5 6 8 10 8 3 0 4-3 3-4l-4-2-2 2c-3-1-4-3-5-5l2-1z" fill="white"></path></svg> WHATSAPP HD</h2><div class="jh-kicker green">${tr('WHATSAPP STATUS OPTIMIZATION','PENGOPTIMUMAN STATUS WHATSAPP')}</div><p>${tr('Preserve your WhatsApp Status video quality.','Kekalkan kualiti video WhatsApp Status.')}</p><ul class="jh-list jh-features"><li>${tr('HD Quality','Kualiti HD')}</li><li>${tr('Reduced Compression','Kurangkan Mampatan')}</li><li>${tr('Easy Processing','Pemprosesan Mudah')}</li></ul><button class="jh-action" data-action="go:ws">${tr('Explore WhatsApp HD','Terokai WhatsApp HD')}</button></div><div class="jh-card"><h2><svg height="32" viewBox="0 0 32 32" width="32"><rect fill="#050609" height="32" rx="8" width="32"></rect><g fill="none" stroke-width="3.5"><path d="M18 5v17a5 5 0 1 1-5-5M18 5q1 7 9 8" stroke="#25f4ee" transform="translate(-1 1)"></path><path d="M18 5v17a5 5 0 1 1-5-5M18 5q1 7 9 8" stroke="#fe2c55" transform="translate(1 -1)"></path><path d="M18 5v17a5 5 0 1 1-5-5M18 5q1 7 9 8" stroke="white"></path></g></svg> TIKTOK HD</h2><div class="jh-kicker">${tr('TIKTOK VIDEO OPTIMIZATION','PENGOPTIMUMAN VIDEO TIKTOK')}</div><p>${tr('Optimize your videos for TikTok.','Optimumkan video untuk TikTok.')}</p><ul class="jh-list jh-features blue"><li>${tr('Optimized Video','Video Dioptimumkan')}</li><li>${tr('TikTok-Friendly','Sesuai untuk TikTok')}</li><li>${tr('Preserve Quality','Kekalkan Kualiti')}</li></ul><button class="jh-action jh-blue" data-action="go:tt">${tr('Explore TikTok HD','Terokai TikTok HD')}</button></div></div>`;
if(page==='checker')html+=checkerView();
if(page==='ws')html+=wsHeadline()+comparison()+whyHD(page)+liveMonitor()+how()+wsPlans()+'<section id="contact" hidden></section>'+'<section id="live-reviews"></section>';
if(page==='tt')html+=headline()+comparison() +whyHD(page)+liveMonitor()+tiktokCards()+'<div id="customerSlot">'+(auditMode?account():customerView())+'</div>' +sec(tr('Processing Method','Kaedah Pemprosesan'),`<div class="method-grid">${[['jerung','Jerung Method'],['hdr',tr('Auto HDR','HDR Automatik')],['resolution',tr('Resolution','Resolusi')]].map(([v,n])=>`<button type="button" data-action="method:${v}" aria-pressed="${method===v}" class="tile method-choice ${method===v?'active':''}"><span class="method-symbol">${methodIcons[v]}</span><span>${n}</span></button>`).join('')}</div>${methodHint()}<fieldset id="codecModePanel" class="codec-mode-panel" hidden><legend>${tr('Codec mode','Mod codec')}</legend><div class="codec-mode-options">${[['original','Original'],['optimized','Optimized']].map(([value,label])=>`<label><input type="radio" name="codecMode" value="${value}" ${codecMode===value?'checked':''}><span>${label}</span></label>`).join('')}</div><small id="codecModeStatus" role="status"></small><small id="bitrateAdvice" role="status" hidden></small></fieldset><div id="resolution" ${method==='resolution'?'':'hidden'}><label>${tr('Target resolution','Resolusi sasaran')}<select id="target">${['720p','1080p','1440p','2160p'].map(v=>`<option value="${v}" ${v===target?'selected':''} ${packageId()==='trial'&&['1440p','2160p'].includes(v)?'disabled':''}>${({'720p':'720p','1080p':'HD','1440p':'2K','2160p':'4K'})[v]}</option>`).join('')}</select></label><small>${packageId()==='trial'?tr('Trial limit: 1080p. Upgrade required for 2K/4K.','Had Trial: 1080p. Naik taraf untuk 2K/4K.'):tr('All resolutions available.','Semua resolusi tersedia.')}</small></div>`)+uploadPanel()+workflow()+plans()+sec(tr('Activate Package via WhatsApp','Aktifkan Pakej melalui WhatsApp'),btn(plan('Monthly'),'contact:Monthly','wide')+btn('Lifetime','contact:Lifetime','wide'),'ttActivation')+ttSupport()+'<section id="contact" hidden></section>'+(auditMode?auditReview():'<section id="live-reviews"></section>')+`<div class="checker-entry">${btn('TikTok Checker ↗','go:checker','primary wide')}</div>`;
app.innerHTML=html;refineLayout();browserNotice();connectHD();if($('live-reviews')&&!tiktokMaintenanceActive())jerungReviews.mountPublic($('live-reviews'),page,tr);positionHeadlineButterflies();$('foot').innerHTML=`${page==='home'?'':`${btn(tr('Terms & Conditions','Terma & Syarat'),'policy:terms')} ${btn(tr('How It Works','Cara Penggunaan'),'policy:how')} ${btn(tr('Privacy Policy','Polisi Privasi'),'policy:privacy')}`}<section id="policy" hidden></section><p class="tag">POWERED BY JERUNG ENGINE</p>© ${new Date().getFullYear()} JERUNG HD. ${tr('All Rights Reserved.','Hak Cipta Terpelihara.')}<p>Designed for Quality. Built for Everyone.</p>`;if(page==='tt'&&!tiktokMaintenanceActive()){if(file)showFile();updateUpload();jobView();if(uploadError)$('meta').textContent=uploadError;if(pay)payment();}if(pkg&&$('contact'))contact(false);if(policy)showPolicy(false);if(page==='ws'||page==='tt')sync();if(page==='checker'&&checkerStatus)$('checkstatus').textContent=checkerStatus;audioState();applyTikTokMaintenance();}
// Audit simulation is opt-in via ?audit=1. Never sends a video or creates a real job.
// Explicit development-only audit; never show simulated processing to production visitors.
const auditMode=['localhost','127.0.0.1','[::1]'].includes(location.hostname) && new URLSearchParams(location.search).get('audit')==='1';
function uploadPanel(){return `<section id="uploadPanel" ${jobStage==='idle'?'':'hidden'}><h2>${tr('Upload Video','Muat Naik Video')}</h2>
<div class="upload-empty" ${file?'hidden':''}><label class="audit-upload" for="videoFile"><span class="upload-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="36" height="36" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path class="upload-arrow" d="M12 14V3m-5 5 5-5 5 5"/><path d="M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/></svg></span><span class="upload-copy"><strong>${tr('Select media','Pilih media')}</strong><small>MP4 / MOV · ${tr('Max','Maks')} <span id="uploadLimit">${packageLimit()}</span></small></span><span class="upload-cta wave-action">${tr('Choose video','Pilih video')}</span></label>
<div class="files-tip"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 5h7l2 2h9v13H3z"/></svg><div><p>${tr('Move video from <b>Gallery</b> to <b>Files</b> for better quality, especially <b>HDR</b> video. Open Gallery and share to Files / <b>Export Unmodified Original</b> to Files.','Pindahkan video dari <b>gallery</b> ke <b>files</b> utk kualiti yang lebih, lebih lebih lagi kalau video <b>HDR</b>. Pergi ke gallery dan share ke files/<b>export unmodified original</b> masuk ke dlm files.')}</p></div></div></div>
<input id="videoFile" class="audit-file" type="file" accept="video/mp4,video/quicktime,.mp4,.mov">
<div class="selected-media" ${file?'':'hidden'}><div class="media-thumb"><video id="preview" controls playsinline preload="metadata" hidden></video><div id="samplePreview" ${sample?'':'hidden'}><span aria-hidden="true">▶</span><small>${tr('Sample','Contoh')}</small></div></div><div class="media-info"><strong class="media-selected">✓ ${tr('Video selected','Video dipilih')}</strong>${file?'<p id="meta" role="status"></p>':''}<div id="fileMetadata" class="audit-meta" ${file?'':'hidden'}></div><button type="button" class="change-video" id="changeVideo">${tr('Change video','Tukar video')}</button></div></div>
<div id="mediaDetails" class="media-details" ${file?'':'hidden'}></div>
${file?'':'<p id="meta" role="status"></p>'}${auditMode?btn(tr('Use Sample Video','Guna Video Contoh'),'sample','wide',!!file):''}${btn(tr('Continue','Teruskan'),'startJob','primary wide wave-action',!canStart())}<div id="upgradeHint" hidden></div><small id="uploadNote">${auditMode?tr('AUDIT MODE · Simulated processing only. No upload to server.','MOD AUDIT · Simulasi sahaja. Tiada muat naik ke server.'):tr('Sign in to check processing availability.','Log masuk untuk semak ketersediaan pemprosesan.')}</small>${auditMode?`<label class="audit-check"><input type="checkbox" id="simulateError" ${jobFail?'checked':''}> ${tr('Simulate processing error (audit only)','Simulasi ralat (audit sahaja)')}</label>`:''}</section>`}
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
    if (manualSplit === null && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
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
function showFile(){let v=$('preview');if(!v||!file)return;const update=()=>{const el=$('fileMetadata');if(!el)return;el.hidden=false;el.innerHTML=[[tr('File Size','Saiz Fail'),(file.size/1000000).toFixed(2)+' MB'],[tr('Resolution','Resolusi'),meta?meta.w+' × '+meta.h:'—'],[tr('Duration','Tempoh'),meta?meta.d+'s':'—'],[tr('Format','Format'),file.name.split('.').pop().toUpperCase()],[tr('Video Codec','Codec Video'),mediaInfo?.videoCodec||tr('Unknown','Tidak diketahui')],[tr('Frame Rate','Kadar Bingkai'),mediaInfo?.fps?mediaInfo.fps+' FPS':tr('Unknown','Tidak diketahui')],...(localEnabled()?[[tr('Video Bitrate','Bitrate Video'),mediaInfo?.videoBitrate?(mediaInfo.videoBitrate/1000000).toFixed(2)+' Mbps':tr('Unknown','Tidak diketahui')]]:[])].map(([k,val])=>`<div><small>${k}</small><strong>${esc(val)}</strong></div>`).join('');renderMediaDetails()};$('meta').textContent=file.name;update();document.querySelector('[data-action="startJob"]').disabled=!canStart();if(sample)return;const current=file;inspectVideoFile(current).then(info=>{if(file===current&&v.isConnected){mediaInfo=info;update()}}).catch(()=>{});const text=()=>`${current.name} · ${(current.size/1000000).toFixed(2)} MB${meta?` · ${meta.w}×${meta.h} · ${meta.d}s`:''} · ${tr('FPS / codec: backend verification required','FPS / codec: perlu pengesahan backend')}`;$('meta').textContent=current.name;v.hidden=false;v.onloadedmetadata=()=>{if(file!==current||!v.isConnected)return;meta={w:v.videoWidth,h:v.videoHeight,d:Number.isFinite(v.duration)?v.duration.toFixed(1):'—'};$('meta').textContent=current.name;update()};v.onerror=()=>{if(v.isConnected)$('meta').textContent=text()+' · '+tr('Preview unsupported; file retained.','Preview tidak disokong; fail dikekalkan.')};v.onplay=()=>{playing=false;updateControl();$('before')?.pause();$('after')?.pause();audioState()};v.onpause=audioState;v.onended=audioState;v.src=url;}
const contacts = [
  ['Joy', '601128122804'],
  ['Kyla', '601121956954'],
  ['Dini', '601121127124']
];

function contact(scroll = true) {
  if (tiktokMaintenanceActive()) return;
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
function showPolicy(scroll=true){let p=$('policy');p.hidden=false;let scope=page==='ws'?'ws':'tt';p.innerHTML=`<div class="row"><h2>${policy==='terms'?tr('Terms & Conditions','Terma & Syarat'):policy==='privacy'?tr('Privacy Policy','Polisi Privasi'):tr('How It Works','Cara Penggunaan')}</h2>${btn('×','closePolicy')}</div>`+(window.POLICIES?.[scope]?.[policy]?.[lang]||unavailable());if(scroll)p.scrollIntoView({behavior:'smooth',block:'start'})}
function navigate(v){if(trialRules.open)trialRules.close();trialTutorialReturn=false;if(page==='checker')clearChecker();if(page==='tt'&&v!=='tt'&&jobStage!=='idle'){stopJob();jobStage='idle'}observer?.disconnect();comparisonVisibility=null;activeCompare=false;manualSplit=null;compareTime=0;playing=!matchMedia('(prefers-reduced-motion: reduce)').matches;pkg='';pay='';policy='';page=v;render();window.scrollTo(0,0)}
document.addEventListener('input',e=>{if(tiktokMaintenanceActive())return;let t=e.target;if(t.id==='auditReviewText'&&auditMode){auditText=t.value;document.querySelector('[data-action="auditSubmit"]').disabled=!auditStars||!auditText.trim()}if(t.id==='payName')paymentName=t.value;if(t.id==='payPhone')paymentPhone=t.value;if(t.id==='link'){checkerLink=t.value;clearChecker()}});document.addEventListener('change',e=>{if(tiktokMaintenanceActive())return;let t=e.target;if(t.name==='codecMode'){if(localEnabled()&&!auditBusy()&&['original','optimized'].includes(t.value)&&(t.value==='original'||localCaps()?.optimized)){codecMode=t.value;updateUpload()}return}if(t.id==='simulateError')jobFail=t.checked;if(t.id==='target')target=t.value;if(t.id==='receipt'){paymentReceipt=t.files[0]||null;$('receiptName').textContent=paymentReceipt?.name||''}if(t.id!=='videoFile')return;let f=t.files[0];if(!f)return;uploadError='';if(!/\.(mp4|mov)$/i.test(f.name)||!validSize(f.size,packageId())){uploadError=tr('Choose a non-empty MP4 or MOV up to ','Pilih MP4 atau MOV yang tidak kosong sehingga ')+packageLimit()+'.';$('meta').textContent=uploadError;updateUpgradeHint(f.size);t.value='';return}if(auditBusy())return;if(jobStage!=='idle'){stopJob();jobStage='idle'}if(url)URL.revokeObjectURL(url);file=f;codecMode='original';sample=false;meta=null;mediaInfo=null;url=URL.createObjectURL(f);render()});
document.addEventListener('click',e=>{if(tiktokMaintenanceActive()&&e.target.closest('.tt-maintenance-locked')){e.preventDefault();return;}if(e.target.closest('#changeVideo')){if(!auditBusy())document.getElementById('videoFile')?.click();return}let b=e.target.closest('[data-action]');if(!b||b.disabled)return;let [a,v]=b.dataset.action.split(':');if(a==='auditPackage'&&auditMode&&auditAccount&&!auditBusy()&&['trial','monthly','lifetime'].includes(v)){auditPackage=v;if(v==='trial'&&['1440p','2160p'].includes(target))target='1080p';const r=auditReviews[v];auditStars=r?.stars||0;auditText=r?.text||'';auditEditing=!r;if(file&&!validSize(file.size,v)){resetJob(true)}else render()}else if(a==='auditReset'&&auditMode&&!auditBusy()){auditUsed=auditSuccess=auditFirst=auditStars=0;auditPackage='trial';target='1080p';auditText='';auditReviews={};auditEditing=true;resetJob(true)}else if(a==='auditStar'&&auditMode&&auditAccount&&auditSuccess>0){auditStars=Number(v);refreshAuditPanels()}else if(a==='auditSubmit'&&auditMode&&auditAccount&&auditSuccess>0&&auditStars>=1&&auditStars<=5&&auditText.trim()){auditReviews[auditPackage]={stars:auditStars,text:auditText.trim()};auditEditing=false;refreshAuditPanels()}else if(a==='auditEdit'&&auditMode&&auditAccount&&auditSuccess>0){auditEditing=true;refreshAuditPanels()}else if(a==='googleAudit'&&auditMode){auditAccount=true;render()}else if(a==='googleOut'&&auditMode){auditAccount=false;render()}else if(a==='sample'&&auditMode){sample=true;file={name:'Sample_Video.mp4',size:48200000};meta={w:1080,h:1920,d:32};mediaInfo={videoCodec:'HEVC / H.265',fps:60,range:'HDR',audio:'AAC',sample:true};render()}else if(a==='startJob')startJob();else if(a==='retryJob'){jobFail=false;startJob()}else if(a==='cancelJob')resetJob();else if(a==='resetJob')resetJob(true);else if(a==='demoDownload'){if($('jobNotice'))$('jobNotice').textContent=tr('Audit only — no processed file was generated.','Audit sahaja — tiada fail output dijana.')}else if(a==='go')navigate(v);else if(a==='device'){device=v;render()}else if(a==='method'){method=v;render()}else if(a==='trialRules'){openTrialRules(b)}else if(a==='contact'){if(page==='ws'&&v==='Trial')openTrialRules(b);else{pkg=v;contactDevice='';contact()}}else if(a==='cd'){contactDevice=v;contact(false)}else if(a==='closeContact'){pkg='';$('contact').hidden=true}else if(a==='music'){music=!music;b.classList.toggle('on',music);b.setAttribute('aria-checked',String(music));b.nextElementSibling.textContent=music?'ON':'OFF';audioState()}else if(a==='tryTrial'){
  const entry = document.querySelector('.google-entry') || $('uploadPanel');
  entry.tabIndex = -1;
  entry.focus({preventScroll:true});
  entry.scrollIntoView({block:'center'});
}else if(a==='remove')resetJob(true);else if(a==='pay'){pay=v;payment(true)}else if(a==='closePay'){pay='';$('payment').hidden=true}else if(a==='check')checkVideo();else if(a==='policy'){if(v==='how'&&page==='ws')$('how').scrollIntoView({behavior:'smooth'});else{policy=v;showPolicy()}}else if(a==='closePolicy'){policy='';$('policy').hidden=true}});
$('back').onclick=()=>navigate(page==='checker'?'tt':'home');$('language').onclick=()=>{lang=lang==='en'?'bm':'en';uploadError='';checkerStatus='';render()};document.addEventListener('visibilitychange',()=>{comparisonVisibility?.();audioState()});
window.addEventListener('whatsapp-review-link', () => navigate('ws'));
const reviewReturn = sessionStorage.getItem('review-login-return');
sessionStorage.removeItem('review-login-return');
if (jerungReviews.hasWhatsAppToken) navigate('ws');
else if (reviewReturn === 'admin') location.replace('/joyniky/?reviews');
else if (reviewReturn === 'tt') navigate('tt');
else if (new URLSearchParams(location.search).get('page') === 'checker') navigate('checker');
else if (referral !== null) navigate('tt');
else if (new URLSearchParams(location.search).get('page') === 'ws') navigate('ws');
else if (new URLSearchParams(location.search).get('page') === 'tt') navigate('tt');
else render();
