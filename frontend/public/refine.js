/* Post-processing guide: bilingual, links to the exact Studio login supplied by the owner. */
const studioLogin='https://www.tiktok.com/login?redirect_url=https%3A%2F%2Fwww.tiktok.com%2Ftiktokstudio%2Fupload%3Ffrom%3Dcreator_center%26tab%3Dvideo&enter_method=redirect&enter_from=tiktokstudio';
function postProcessGuide(){
 const link=(label,cls='guide-link')=>`<a class="${cls}" href="${esc(studioLogin)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
 const laptop='<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="4" y="4" width="16" height="12" rx="2"/><path d="M2 18h20l-1 2H3z"/></svg>';
 const phone='<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="7" y="2" width="10" height="20" rx="2.5"/><path d="M10 18h4M10 5h4"/></svg>';
 const rows=[
 `<strong>${tr('Do not edit the downloaded video.','Jangan edit video selepas download.')}</strong><p>${tr('Keep the processed file unchanged to avoid additional compression and potential quality loss.','Pastikan video yang sudah di-download tidak diubah lagi. Ini untuk mengelakkan compression semula dan risiko video tidak HD.')}</p>`,
 `<strong>${tr('Log in via the TikTok website.','Log in melalui TikTok website.')}</strong><p>${tr('After downloading, use TikTok Studio in your browser.','Selepas download, gunakan TikTok Studio melalui browser.')}</p>${link(tr('Log in to TikTok Studio','Log in ke TikTok Studio'),'guide-login')}<div class="guide-devices"><div class="guide-device">${laptop}<div><strong>${tr('Computer / Laptop','Komputer / Laptop')}</strong><p>${tr('Log in directly to','Log in terus ke')} ${link('TikTok Studio')}.</p></div></div><div class="guide-device">${phone}<div><strong>${tr('Phone','Telefon')}</strong><p>${tr('Open','Buka')} ${link('TikTok Studio')} ${tr('in Chrome, Safari or Edge. Enable','melalui Chrome, Safari atau Edge. Pastikan')} <b>${tr('Desktop Site','Desktop Site diaktifkan')}</b>.</p></div></div></div>`,
 `<strong>${tr('Select Add video.','Pergi ke Add video.')}</strong><p>${tr('Once logged in, select the processed video you saved.','Selepas berjaya log in, pilih video yang telah disimpan.')}</p>`,
 `<strong>${tr('Wait for the upload to finish.','Tunggu video siap upload.')}</strong><p>${tr('Upload time depends on file size and connection speed.','Masa upload bergantung pada saiz fail dan kelajuan internet.')}</p>`,
 `<strong>${tr('Prepare caption and hashtags.','Sediakan caption dan hashtag.')}</strong><p>${tr('Complete both before posting.','Letakkan caption dan hashtag siap-siap sebelum post.')}</p>`,
 `<strong>${tr('Choose Post now or Scheduled.','Pilih Post now atau Scheduled.')}</strong><p>${tr('Make sure','Pastikan')} <b class="guide-highlight">High quality uploads</b> ${tr('is ON if available.','diaktifkan (ON) jika tersedia.')}</p>`,
 `<strong>${tr('Review copyright and content checks.','Semak copyright dan content check.')}</strong><p>${tr('Before posting, ensure','Sebelum post, pastikan')} <b class="guide-highlight">Music copyright</b> ${tr('and','dan')} <b class="guide-highlight">Content check lite</b> ${tr('show green results.','menunjukkan status hijau.')}</p><div class="guide-note">${tr('If Content check lite takes too long, you may proceed if Music copyright is green, but the content check is still pending. A green music check does not guarantee permission to use a song.','Jika Content check lite terlalu lama, boleh terus post apabila Music copyright sudah hijau, tetapi semakan kandungan masih belum selesai. Status hijau muzik bukan jaminan hak penggunaan lagu.')}</div>`
 ];
 return `<details id="postGuideDetails"><summary><span><strong>${tr('Guide After Processing','Panduan Selepas Proses')}</strong><small>${tr('7 steps · Download to TikTok Studio','7 langkah · Download hingga post TikTok Studio')}</small></span><span class="guide-chevron" aria-hidden="true"></span></summary><div class="guide-intro">${tr('How to upload while preserving video quality','Cara upload untuk kekalkan kualiti video')}</div><ol>${rows.map(row=>`<li>${row}</li>`).join('')}</ol></details>`;
}
let packageNeonObserver;
function decoratePackages(main){
 packageNeonObserver?.disconnect();
 const cards=main.querySelectorAll('.neon-plan');
 const ns='http://www.w3.org/2000/svg';
 if('IntersectionObserver' in window)packageNeonObserver=new IntersectionObserver(entries=>entries.forEach(e=>e.target.classList.toggle('neon-visible',e.isIntersecting)));
 const upload=main.querySelector('#uploadPanel');if(upload)packageNeonObserver?.observe(upload);
 for(const card of cards){
  const svg=document.createElementNS(ns,'svg');svg.setAttribute('class','package-trace');svg.setAttribute('aria-hidden','true');
  for(const cls of ['trace-base','trace-tail','trace-pulse','trace-head']){
   const rect=document.createElementNS(ns,'rect');rect.setAttribute('class',cls);rect.setAttribute('x','1');rect.setAttribute('y','1');rect.setAttribute('rx','12');rect.setAttribute('pathLength','100');svg.append(rect);
  }
  card.append(svg);packageNeonObserver?.observe(card);
 }
}
function ttSupport(){
 const ws=page==='ws';
 const people=contacts.map(([name,number],i)=>{
  const message=`Hi ${name}, saya ada soalan tentang ${ws?'WhatsApp':'Tiktok'} JERUNG HD.`;
  return `<a class="support-person" href="https://wa.me/${number}?text=${encodeURIComponent(message)}" target="_blank" rel="noopener noreferrer"><span class="support-avatar" aria-hidden="true">${name[0]}</span><span class="support-name"><strong>${name}</strong><small>${i===0?'Owner':'Admin'}</small></span><span class="support-chat" aria-hidden="true"><svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 3a9 9 0 0 0-8 13l-1 5 5-1a9 9 0 1 0 4-17Z"/><path d="M8 8c0 4 4 8 8 8l1-2-3-2-1 1c-2-1-3-2-4-4l1-1-1-2Z"/></svg></span></a>`
 }).join('');
 return `<section id="ttSupport" class="service-support"><details><summary><span class="support-title"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><path d="M3 12a9 9 0 0 1 18 0v5a2 2 0 0 1-2 2h-4M3 12v4a2 2 0 0 0 2 2h2v-7H5a2 2 0 0 0-2 2m18-1v4a2 2 0 0 1-2 2h-2v-7h2a2 2 0 0 1 2 2"/></svg><strong>${tr('Need help? Contact admin','Ada masalah? Contact admin')}</strong></span><span class="support-chevron" aria-hidden="true"></span></summary><div class="support-list">${people}</div></details></section>`
}
/* Layout-only composition pass; original visual and interaction markup stays in app.js. */
function refineLayout(){
 const main=document.getElementById('app'), q=s=>main.querySelector(s), el=(tag,cls)=>{let n=document.createElement(tag);n.className=cls;return n};
 const brand=q('.premium-brand'),musicRow=q('.music-row');
 if(brand&&musicRow)brand.appendChild(musicRow);
 packageNeonObserver?.disconnect();
 if(page==='home'){q('.jh-hero')?.querySelectorAll('p:empty').forEach(x=>x.remove());return}
 if(!['ws','tt'].includes(page))return;
 const headline=q('.editorial-hero'), comparison=q('.comparison');
 if(headline&&comparison){
   const hero=el('div','refined-product-hero'), left=el('div','hero-primary');
   headline.before(hero);hero.append(comparison,left);left.append(headline);
   const svg=headline.querySelector('svg');
   if(svg)svg.setAttribute('viewBox',page==='ws'?'7 -5 326 194':'7 -5 326 180');
 }
 let why=q('.why-hd'), monitor=q('#liveMonitor'), how=q('#how');

 if(page==='ws'){
   const plans=q('#ws-packages'), grid=plans?.querySelector('.ws-package-grid'), trial=grid?.querySelector('.ws-trial');
   if(grid&&trial){plans.before(trial);trial.classList.add('refined-trial')}
   grid?.querySelectorAll('.membership-card').forEach(card=>{
      const price=card.querySelector('.price'), old=card.querySelector('s'), promo=card.querySelector('.promo'), badge=card.querySelector('.ws-best-value');
      if(price){const line=el('div','refined-price-line');price.before(line);line.append(price);if(old)line.append(old)}
      if(promo){const priceBox=card.querySelector('.refined-price-line')?.parentElement;priceBox?.append(promo)}
      if(badge){const title=card.querySelector('h3');title.append(badge)}
   });
   const featureList=grid?.querySelector('.membership-card .feature-list');
   if(featureList){let common=el('div','refined-common');common.innerHTML='<strong>'+tr('Included in all paid packages','Termasuk dalam semua pakej berbayar')+'</strong>';common.append(featureList.cloneNode(true));grid.querySelectorAll('.feature-list').forEach(x=>x.remove());grid.after(common)}
   if(how){const note=how.querySelector('.ws-guide-limits');if(note)note.remove();const tabs=how.querySelector('.grid');tabs?.classList.add('device-tabs')}
   const hero=q('.refined-product-hero'),contact=q('#contact'),reviews=q('#live-reviews');
   hero.after(monitor,trial,plans,contact,how,why,reviews);
   reviews.insertAdjacentHTML('afterend',ttSupport());
 }else{
   const account=q('#customerSlot'), methodGrid=q('.method-grid'), methodSection=methodGrid?.closest('section'), upload=q('#uploadPanel'), job=q('#jobPanel'), links=q('.tt-links');
   const pricing=q('.packages')?.closest('section');if(pricing){pricing.id='tt-packages';pricing.querySelectorAll('.membership-card').forEach(card=>{const price=card.querySelector('.price'),old=card.querySelector('s');if(price&&old){const line=el('div','refined-price-line');price.before(line);line.append(price,old)}})}
   const hero=q('.refined-product-hero'), payment=q('#payment'), contact=q('#contact'), activation=q('#ttActivation'), support=q('#ttSupport'), reviews=q('#auditReviewPanel,#live-reviews'), checker=q('.checker-entry');
   const workspace=el('div','refined-workspace');
   workspace.append(methodSection,upload);methodSection.classList.add('refined-methods');
   const guide=el('section','post-process-guide');guide.id='postProcessGuide';guide.innerHTML=postProcessGuide();
   hero.after(monitor,account,workspace,job,guide,pricing,payment,activation,contact,why,links,reviews,support,checker);

 }
 decoratePackages(main);

}
document.addEventListener('click',e=>{
 const jump=e.target.closest('[data-jump]');if(jump){const dst=document.getElementById(jump.dataset.jump);dst?.scrollIntoView({behavior:'smooth',block:'start'});return}
},true);
