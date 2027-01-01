/* Exercise the shipped public UI against deterministic responses with the real API contract.
   No live account, payment, review or processing request is sent. */
const assert = require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const {createServer}=require('node:http');
const {resolve,extname}=require('node:path');
const {once}=require('node:events');
const {chromium,webkit}=require('playwright');
const browserFixtures=require('../fixtures/browser-user-agents.json');
const fixtureUA=name=>browserFixtures.find(f=>f.name===name).ua;
const root=resolve(__dirname,'../dist');
const sample=resolve(root,'assets/before.mp4');
const media={'html':'text/html','js':'text/javascript','mjs':'text/javascript','css':'text/css','jpg':'image/jpeg','mp4':'video/mp4','mp3':'audio/mpeg'};
const browserName=process.env.OCEAN_BROWSER||'chromium';
let sseEnabled=false,sseFixture=null,wsMonitorFixture=null,ttMonitorFixture=null,ttSseEnabled=false;
const calls=[];
const sseClients=new Set(),ttSseClients=new Set();
const sseFrame=data=>'event: snapshot\ndata: '+JSON.stringify(data)+'\n\n';
const server=createServer(async(req,res)=>{
  const path=new URL(req.url,'http://localhost').pathname;
  // Use actual same-origin HTTP for both WS monitor transports. Intercepted
  // synthetic replies racing a document navigation can surface spurious
  // WebKit access-control exceptions. Keep the real disconnect/fallback test
  // and count requests at the server, without Playwright interception.
  if(path==='/api/hd/monitor/ws/events'){
    calls.push([path,req.method,'']);
    if(!sseEnabled){res.writeHead(503);res.end();return}
    res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','X-Accel-Buffering':'no'});
    sseClients.add(res);res.on('close',()=>sseClients.delete(res));
    res.write(sseFrame(sseFixture));return;
  }
  if(path==='/api/hd/monitor/ws'){
    calls.push([path,req.method,'']);
    const data=wsMonitorFixture??{online:false,bots:{trial:'online',lifetime:'offline'},processing:2,today:7,total:45,todayComplete:false};
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));return;
  }
  if(path==='/api/hd/monitor/tt/events'){
    calls.push([path,req.method,'']);
    if(!ttSseEnabled){res.writeHead(503);res.end();return}
    res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','X-Accel-Buffering':'no'});
    ttSseClients.add(res);res.on('close',()=>ttSseClients.delete(res));
    res.write(sseFrame(ttMonitorFixture));return;
  }
  if(path==='/api/hd/monitor/tt'){
    calls.push([path,req.method,'']);
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
    res.end(JSON.stringify(ttMonitorFixture??{online:true,processing:2,today:7,total:45}));return;
  }
  try {
    const file=resolve(root,'.'+(path==='/'?'/index.html':path));
    if(!file.startsWith(root+'/'))throw Error('path');
    const data=await readFile(file);
    res.writeHead(200,{'Content-Type':media[extname(file).slice(1)]||'application/octet-stream'});res.end(data);
  }catch{res.writeHead(404);res.end()}
});

async function run(){
 server.listen(0,'127.0.0.1'); await once(server,'listening');
 const origin='http://127.0.0.1:'+server.address().port;
 const browser=await (browserName==='webkit'?webkit:chromium).launch(browserName==='chromium'&&process.env.OCEAN_CHROMIUM?{executablePath:process.env.OCEAN_CHROMIUM,args:['--no-sandbox']}:{});
 try {
 const reviewToken='A'.repeat(43)+'.'+'b'.repeat(64);let reviewOpened=0,reviewSubmitted=0;let wsRatingFixture=null;let account={login:'/auth/google'},fail=false,allowLocal=false,settleFailures=0,authorizeFailures=0;const settlements=[],authorizations=[];
 const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
 const page=await context.newPage();const errors=[];page.on('pageerror',err=>{errors.push(err.message);console.error('Browser pageerror at '+page.url()+': '+err.message);});
 await page.route(url=>url.origin!==origin||!['/api/hd/monitor/ws','/api/hd/monitor/ws/events','/api/hd/monitor/tt','/api/hd/monitor/tt/events'].includes(url.pathname),async route=>{
   const url=new URL(route.request().url());
   if(url.origin!==origin){return route.abort();}
   if(!url.pathname.startsWith('/api/'))return route.continue();
   calls.push([url.pathname,route.request().method(),url.search]);
   const json=(obj,status=200)=>route.fulfill({json:obj,status});
   switch(url.pathname){
     case '/api/hd/account':return json(account);
     case '/api/hd/checker':return json({username:'test',stats:{views:10,likes:1,comments:1,shares:1,saves:1,engagement:30},technical:null});
     case '/api/hd/local-authorize':{authorizations.push(route.request().postDataJSON());if(authorizeFailures>0){authorizeFailures--;return json({},503)}return allowLocal?json({token:'test-permit',expiresAt:Date.now()+60000}):json({},403)}
     case '/api/hd/local-settle':{const body=route.request().postDataJSON();settlements.push(body);if(settleFailures>0){settleFailures--;return json({},503)}return json({state:body.outcome,replayed:false})}
     case '/api/hd/process':return route.fulfill({status:200,contentType:'application/x-ndjson',body:fail?'{"error":true}\n':'{"percent":42}\n{"download":"/download/fixture"}\n'});
     case '/api/hd/recipient':return json({recipient:'Test recipient',whatsapp:'60000000000',qr:'/assets/logo.jpg',revision:1,referral:'fixture'});
     case '/api/ws/reviews/me':
       if(route.request().headers().authorization!=='Bearer '+reviewToken)return json({},403);
       if(route.request().method()==='POST'){reviewSubmitted++;return route.fulfill({status:204,body:''})}
       return json({packageId:'monthly',displayName:'Tester',rating:null,comment:'',editing:false});
     case '/api/ws/reviews/opened':
       if(route.request().method()!=='POST'||route.request().headers().authorization!=='Bearer '+reviewToken)return json({},403);
       reviewOpened++;return route.fulfill({status:204,body:''});
     case '/api/ws/reviews':return json(wsRatingFixture??{reviews:[],average:null,total:0,more:false});
     case '/api/tt/reviews':return json({reviews:[],average:null,total:0,more:false});
     default:return json({},403);
   }
 });
 const click=(selector)=>page.locator(selector).click();
 const waitText=(selector,value)=>page.locator(selector).filter({hasText:value}).waitFor();
 async function noOverflow(){assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'horizontal overflow '+await page.evaluate(()=>document.documentElement.scrollWidth));}
 const wsOffers=[['Weekly','RM10'],['Monthly','RM25'],['Lifetime','RM80']];
 async function checkWsPrices(){
   for(const [plan,price] of wsOffers){
     const card=page.locator('#ws-packages article').filter({has:page.locator('[data-action="contact:'+plan+'"]')});
     assert.equal(await card.locator('s').count(),0);
     assert.equal(await card.locator('.price').innerText(),price);
     assert.equal(await card.locator('.promo').count(),0);
   }
   assert.ok(!(await page.locator('#ws-packages').innerText()).includes('RM100'));
   assert.equal(await page.locator('#ws-packages .promo').count(),0);
   assert.equal(await page.locator('.ws-trial .promo').count(),0);
 }
 async function checkWsFeatures(){
   const bm=(await page.locator('[data-ws-plan="Weekly"] h3').innerText())==='Mingguan';
   const plans=[['Trial',100],['Weekly',100],['Monthly',150],['Lifetime',200]];
   const cards=[];
   for(const [plan,limit] of plans){
     const card=page.locator('[data-ws-plan="'+plan+'"]');
     assert.equal(await card.count(),1);
     assert.ok((await card.locator('.ws-plan-description').innerText()).trim().length>10);
     const features=await card.locator('.feature-list li').allTextContents();
     assert.ok(features.includes(bm?'Pemprosesan Video HD':'HD Video Processing'));
     assert.ok(features.includes(limit+' MB/video'));
     assert.ok(features.includes('Auto Split 90s'));
     assert.ok(features.includes(plan==='Trial'?(bm?'3 video berjaya · tiada reset automatik':'3 successful videos · no automatic reset'):(bm?'Penggunaan tanpa had':'Unlimited usage')));
     assert.equal(features.includes(bm?'Pemprosesan Gambar HD':'HD Image Processing'),plan!=='Trial');
     assert.equal(features.includes('TikTok Video Downloader'),plan==='Lifetime');
     assert.ok(!/iOS|Android/i.test(features.join(' ')));
     const geometry=await card.evaluate(el=>{
       const button=el.querySelector('button');
       const b=button.getBoundingClientRect(),c=el.getBoundingClientRect();
       // Neon SVG deliberately paints beyond the border; measure actual content,
       // not decorative stroke overflow.
       const outside=[...el.querySelectorAll('h3,p,li,button,.promo,.price,s,.ws-plan-duration')].filter(child=>{
         const r=child.getBoundingClientRect();
         const range=document.createRange();range.selectNodeContents(child);
         return r.left<c.left-1||r.right>c.right+1||[...range.getClientRects()].some(t=>t.left<c.left-1||t.right>c.right+1);
       }).map(child=>child.textContent);
       return {top:c.top,bottom:c.bottom,buttonBottom:b.bottom,height:b.height,outside};
     });
     assert.deepEqual(geometry.outside,[],plan+' content overflow');
     assert.ok(geometry.height>=44,plan+' touch target');
     if(plan!=='Trial')cards.push(geometry);
   }
   for(let i=0;i<cards.length;i++)for(let j=i+1;j<cards.length;j++){
     if(Math.abs(cards[i].top-cards[j].top)<2){
       assert.ok(Math.abs(cards[i].bottom-cards[j].bottom)<2,'paid card heights differ');
       assert.ok(Math.abs(cards[i].buttonBottom-cards[j].buttonBottom)<2,'paid buttons not aligned');
     }
   }
   assert.equal(await page.locator('#ws-packages .refined-common').count(),0);
 }
 async function checkWsPayment(){
   for(const [plan,price] of wsOffers){
     await click('[data-action="contact:'+plan+'"]');
     assert.ok((await page.locator('#contact h2').innerText()).endsWith(price));
     await click('[data-action="cd:iOS"]');
     const links=await page.locator('#contact a[href^="https://wa.me/"]').evaluateAll(a=>a.map(el=>new URL(el.href).searchParams.get('text')));
     assert.equal(links.length,3);
     for(const message of links)assert.ok(message.includes('('+price+')')&&message.includes('iOS'));
     await click('[data-action="closeContact"]');
   }
   await click('[data-action="policy:terms"]');
   const terms=await page.locator('#policy').innerText();
   for(const [,price] of wsOffers)assert.ok(terms.includes(price));
   assert.ok(!/\bRM(?:6|16|60)\b|promotional prices|harga promosi/i.test(terms));
   assert.ok(!terms.includes('RM100'));
   await click('[data-action="closePolicy"]');
 }
 await page.goto(origin+'/');await page.locator('.ambient-ocean').waitFor();
 assert.equal(await page.locator('.jh-card').count(),2);
 // Music must be opt-in, use the shipped audio, and pause on toggle-off.
 assert.equal(await page.locator('#bgm').getAttribute('src'),'assets/bgm.mp3');
 assert.equal(await page.locator('[data-action="music"]').getAttribute('aria-checked'),'false');
 assert.ok(await page.locator('#bgm').evaluate(a=>a.paused));
 await click('[data-action="music"]');
 assert.equal(await page.locator('[data-action="music"]').getAttribute('aria-checked'),'true');
 await page.waitForFunction(()=>{
   const a=document.getElementById('bgm');
   return !a.paused&&a.currentTime>0&&Math.abs(a.volume-.2)<.001;
 });
 await click('[data-action="music"]');
 assert.equal(await page.locator('[data-action="music"]').getAttribute('aria-checked'),'false');
 assert.ok(await page.locator('#bgm').evaluate(a=>a.paused));
 await noOverflow();
 await page.waitForFunction(()=>window.JerungScenesV3.scenes.length===7);
 assert.equal(await page.locator('.ambient-bubble').count(),8);
 assert.ok(await page.evaluate(()=>document.body.classList.contains('ambient-still')));
 await click('[data-action="go:ws"]');
 await waitText('#liveMonitor','Online');
 await waitText('#liveMonitor','Lifetime: Offline · Trial: Online');
 await waitText('#liveMonitor','Recorded today (partial)');
 assert.deepEqual(await page.locator('#liveMonitor .stats strong').allTextContents(),['2','7','45']);
 assert.ok(await page.evaluate(()=>document.querySelector('.refined-product-hero').firstElementChild.classList.contains('comparison')));
 assert.equal(await page.locator('.package-trace').count(),4);
 await noOverflow();await checkWsPrices();await checkWsFeatures();await checkWsPayment();
 await click('[data-action="contact:Trial"]');
 const rules=page.locator('#ws-trial-rules');
 await rules.waitFor({state:'visible'});
 assert.equal(await rules.locator('h2').innerText(),'Before you start');
 assert.equal(await rules.locator('ol li').count(),4);
 assert.equal(await rules.locator('.trial-group-link').getAttribute('href'),'https://chat.whatsapp.com/JVcWdLt2meMFYaLkqNhHyg?s=cl&p=i&iam=2');
 assert.match(await rules.locator('.trial-bot-note').innerText(),/number is in the group description/);
 assert.match(await rules.locator('li').last().innerText(),/admin in the official WhatsApp group/);
 assert.ok(await rules.locator('[data-trial-continue]').isDisabled());
 assert.ok(await page.locator('#contact').isHidden());
 assert.equal(await page.evaluate(()=>document.activeElement.id),'ws-trial-rules-title');
 for(const width of [320,390,768,1440]){
   await page.setViewportSize({width,height:640});
   assert.ok(await rules.evaluate(d=>d.scrollWidth<=d.clientWidth+1&&d.getBoundingClientRect().width<=innerWidth),'trial dialog overflow');
   assert.equal(await rules.evaluate(d=>getComputedStyle(d).paddingTop),'24px');
   assert.equal(await rules.locator('h2').evaluate(d=>getComputedStyle(d).fontSize),'26px');
   assert.equal(await rules.locator('h3').first().evaluate(d=>getComputedStyle(d).fontSize),'16px');
   assert.equal(await rules.locator('p').first().evaluate(d=>getComputedStyle(d).fontSize),'14px');
 }
 await page.setViewportSize({width:390,height:844});
 await page.keyboard.press('Escape');
 assert.ok(await rules.isHidden());
 assert.equal(await page.evaluate(()=>document.activeElement.dataset.action),'contact:Trial');
 await click('[data-action="contact:Trial"]');
 await click('[data-trial-tutorial]');
 assert.ok(await rules.isHidden());
 await page.waitForFunction(()=>{const r=document.querySelector('#how').getBoundingClientRect();return r.top>=0&&r.top<innerHeight/2});
 assert.ok(await page.locator('#how .trial-return').isVisible());
 await click('[data-action="device:Android"]');
 assert.ok(await page.locator('#how .trial-return').isVisible());
 await click('#watch-android');
 assert.ok(await page.locator('#ios-guide').evaluate(d=>d.open));
 await click('#ios-guide button');
 await click('[data-action="device:iOS"]');
 await click('#watch-ios');
 assert.equal(await page.locator('#ios-guide video').getAttribute('src'),'assets/jerung-ios.mp4');
 await click('#ios-guide button');
 await click('#how .trial-return');
 await rules.locator('#ws-trial-agreement').check();
 assert.ok(await rules.locator('[data-trial-continue]').isEnabled());
 await rules.locator('#ws-trial-agreement').uncheck();
 assert.ok(await rules.locator('[data-trial-continue]').isDisabled());
 await rules.locator('#ws-trial-agreement').check();
 await click('[data-trial-continue]');
 assert.ok(await rules.isHidden());
 assert.equal(await page.locator('#how .trial-return').count(),0);
 assert.ok(await page.locator('#contact button:disabled').count()>0);
 await click('[data-action="cd:iOS"]');
 assert.equal(await page.locator('#contact a[href^="https://wa.me/"]').count(),3);
 await click('[data-action="closeContact"]');
 await click('[data-action="device:Android"]');
 await click('#watch-android');
 assert.ok(await page.locator('#ios-guide').evaluate(d=>d.open));
 assert.ok((await page.locator('#ios-guide video').getAttribute('src')).includes('Android'));
 await click('#ios-guide button');
 await click('#language'); await noOverflow();await checkWsPrices();await checkWsFeatures();await checkWsPayment();
 await click('[data-action="contact:Trial"]');
 assert.equal(await rules.locator('h2').innerText(),'Sebelum anda mula');
 assert.match(await rules.locator('.trial-bot-note').innerText(),/Nombor WhatsApp bot ada dalam description group/);
 assert.match(await rules.locator('li').last().innerText(),/admin dalam group WhatsApp rasmi/);
 assert.ok(await rules.locator('[data-trial-continue]').isDisabled());
 await click('[data-trial-close]');
 assert.ok(await rules.isHidden());
 assert.ok(await page.locator('#contact').isHidden());
 await click('#language');
 // The shipped flag is ON: no account, payment or process traffic and no UI bypass.
 await click('#back'); await click('[data-action="go:tt"]');
 await waitText('#tt-maintenance-notice','NOT AVAILABLE YET');
 assert.equal(await page.locator('.tt-maintenance-tape').count(),2);
 assert.equal(await page.locator('.tt-tape-back').innerText(),'MAINTENANCE MODE');
 assert.equal(await page.locator('.tt-tape-front').innerText(),'NOT AVAILABLE YET');
 assert.equal(await page.locator('#tt-maintenance-notice').evaluate(el=>getComputedStyle(el).position),'fixed');
 assert.equal(await page.locator('#tt-maintenance-notice').evaluate(el=>getComputedStyle(el).pointerEvents),'none');
 assert.ok(await page.locator('.refined-product-hero').evaluate(el=>el.inert));
 assert.ok(await page.locator('.google-button').isDisabled());
 for(const selector of ['#videoFile','[data-action="startJob"]','[data-action="pay:Monthly"]','[data-action="contact:Monthly"]','[data-action="tryTrial"]']){
   assert.ok(await page.locator(selector).isDisabled(), selector+' must be locked');
 }
 await page.locator('[data-action="pay:Monthly"]').dispatchEvent('click');
 assert.ok(await page.locator('#payment').isHidden());
 assert.ok(!calls.some(r=>['/api/hd/account','/api/hd/process','/api/hd/recipient','/api/hd/requests','/api/tt/reviews'].includes(r[0])));
 await click('#language');await waitText('#tt-maintenance-notice','BELUM BOLEH DIGUNAKAN');
 assert.equal(await page.locator('.tt-tape-front').innerText(),'BELUM BOLEH DIGUNAKAN');
 for(const width of [320,390,768,1440]){
   await page.setViewportSize({width,height:844});await noOverflow();
   assert.ok(await page.locator('#tt-maintenance-notice').isVisible());
   const tapeGeometry=()=>page.locator('#tt-maintenance-notice').evaluate(el=>{
     const r=el.getBoundingClientRect();
     return {x:r.x,y:r.y,width:r.width,height:r.height,tapes:[...el.children].map(tape=>{
       const rect=tape.getBoundingClientRect();
       const matrix=new DOMMatrix(getComputedStyle(tape).transform);
       return {cx:rect.x+rect.width/2,cy:rect.y+rect.height/2,slope:matrix.b};
     })};
   });
   await page.evaluate(()=>{document.documentElement.style.scrollBehavior='auto';window.scrollTo(0,0);});
   await page.waitForFunction(()=>window.scrollY===0);
   // Chromium may deliver the viewport resize event after setViewportSize resolves.
   // Wait for the exact corner-to-corner geometry, not merely the overlay visibility.
   await page.waitForFunction(({width,height})=>{
     const el=document.getElementById('tt-maintenance-notice');
     const r=el.getBoundingClientRect();
     if(Math.abs(r.width-width)>.25||Math.abs(r.height-height)>.25||el.children.length!==2)return false;
     const slope=height/Math.hypot(width,height);
     return [...el.children].every((tape,i)=>{
       const style=getComputedStyle(tape);
       const matrix=new DOMMatrix(style.transform);
       return Math.abs(matrix.b-(i===0?slope:-slope))<.00001 &&
         Math.abs(parseFloat(style.width)-(Math.hypot(width,height)+100))<.25;
     });
   },{width,height:844});
   const before=await tapeGeometry();
   assert.ok(before.tapes[0].slope>0 && before.tapes[1].slope<0,'tapes must cross');
   for(const tape of before.tapes){
     assert.ok(Math.abs(tape.cx-width/2)<2 && Math.abs(tape.cy-844/2)<2,'tapes must intersect at viewport center');
   }
   await page.evaluate(()=>window.scrollTo(0,500));
   await page.waitForFunction(()=>window.scrollY>100);
   const after=await tapeGeometry();
   // Browser transforms can introduce tiny subpixel rounding differences.
   for(const key of ['x','y','width','height']){
     assert.ok(Math.abs(after[key]-before[key])<.25,'fixed overlay must not move on scroll');
   }
   for(let i=0;i<2;i++){
     for(const key of ['cx','cy']){
       assert.ok(Math.abs(after.tapes[i][key]-before.tapes[i][key])<.25,'cross must stay fixed when scrolling');
     }
     assert.ok(Math.abs(after.tapes[i].slope-before.tapes[i].slope)<.00001,'cross angle must remain unchanged');
   }
   await page.evaluate(()=>{window.scrollTo(0,0);document.documentElement.style.removeProperty('scroll-behavior');});
 }
 await page.setViewportSize({width:390,height:844});
 await click('#language');
 await click('[data-action="go:checker"]');assert.equal(await page.locator('#tt-maintenance-notice').count(),0);await page.locator('#link').fill('https://www.tiktok.com/@test/video/123');await click('[data-action="check"]');await waitText('#results','@test');
 await click('#back');await waitText('#tt-maintenance-notice','NOT AVAILABLE YET');
 await page.goto(origin+'/?page=tt&audit=1');await waitText('#tt-maintenance-notice','NOT AVAILABLE YET');
 assert.ok(await page.locator('[data-action="googleAudit"]').isDisabled());
 await page.goto(origin+'/');await click('[data-action="go:ws"]');await waitText('#liveMonitor','Online');
 assert.equal(await page.locator('#tt-maintenance-notice').count(),0);
 await checkWsPrices();await checkWsPayment();
 // Simulate the future source-flag change in the test browser only, not via a production override.
 await page.route('**/maintenance.js?*',async route=>{
   const source=await readFile(resolve(root,'maintenance.js'),'utf8');
   assert.ok(source.includes('const TIKTOK_MAINTENANCE_MODE = true;'));
   await route.fulfill({contentType:'text/javascript',body:source.replace('const TIKTOK_MAINTENANCE_MODE = true;','const TIKTOK_MAINTENANCE_MODE = false;')});
 });
 // Leave WS through its real SPA cleanup before hard navigation.
 await click('#back');
 assert.equal(sseClients.size,0);
 await page.goto(origin+'/');await click('[data-action="go:tt"]');
 assert.equal(await page.locator('#tt-maintenance-notice').count(),0);
 await page.locator('.google-button:enabled').waitFor();
 assert.ok(calls.some(r=>r[0]==='/api/hd/account'));
 assert.ok(calls.some(r=>r[0]==='/api/tt/reviews'));
 assert.equal(await page.locator('#ttActivation button').count(),2);
 assert.deepEqual(await page.locator('#tt-packages .membership-card .price').allTextContents(),['RM19.90','RM49.90']);
 await click('[data-action="contact:Monthly"]');await page.locator('#contact a').first().waitFor();
 await click('[data-action="closeContact"]');
 assert.ok(await page.locator('#postGuideDetails').count());
 assert.equal(await page.locator('#postGuideDetails li').count(),7);
 assert.ok(await page.locator('#postGuideDetails a[href*="tiktokstudio"]').count()>0);
 await noOverflow();
 // Signed-in account, actual endpoint dispatch and strict trial limits.
 account={email:'test@example.invalid',now:Date.now(),processing:true,usage:{plan:'trial',remaining:3,resetAt:null}};
 await page.reload();await click('[data-action="go:tt"]');await waitText('#usage','3/3');
 await click('[data-action="method:resolution"]');
 assert.equal(await page.locator('#target option[value="2160p"]').evaluate(option=>option.disabled),true,'4K option must be disabled on Trial');
 await page.locator('#videoFile').setInputFiles(sample);
 await page.locator('#fileMetadata').filter({hasText:'Video Codec'}).waitFor();
 assert.ok(await page.locator('#codecModePanel').isHidden(),'local-only codec UI must be hidden while feature flag is off');
 assert.equal(await page.locator('[data-action="method:hdr"]').isDisabled(),false);
 assert.ok(!calls.some(r=>r[0].startsWith('/api/hd/local-')));
 await page.locator('[data-action="startJob"]:enabled').waitFor();
 await click('[data-action="startJob"]');
 await page.locator('#jobOutput a[href$="/download/fixture"]').waitFor();
 assert.ok(await page.locator('#postGuideDetails').evaluate(d=>d.open));
 assert.ok(calls.some(r=>r[0]==='/api/hd/process'&&r[1]==='POST'&&r[2].includes('method=resolution')));
 await click('[data-action="resetJob"]');await page.locator('#videoFile').setInputFiles(sample);
 fail=true;await click('[data-action="startJob"]');await waitText('#jobPanel','Processing Failed');
 fail=false;await click('[data-action="retryJob"]');await page.locator('#jobOutput a').waitFor();
 await click('[data-action="resetJob"]');
 await click('[data-action="pay:Monthly"]');await waitText('#recipient','Test recipient');assert.ok(await page.locator('#payForm button:enabled').count());
 await click('[data-action="closePay"]');
 await click('[data-action="go:checker"]');await page.locator('#link').fill('https://www.tiktok.com/@test/video/123');await click('[data-action="check"]');await waitText('#results','@test');
 await click('#back');
 // Mobile / desktop alternate viewport and language, no horizontal overflow.
 for(const width of [320,768,1440]){
   await page.setViewportSize({width,height:900});await noOverflow();
   await click('#language');await noOverflow();await click('#language');await click('#back');
   await noOverflow();await click('[data-action="go:ws"]');await noOverflow();await checkWsPrices();await checkWsFeatures();
   await click('#language');await noOverflow();await checkWsPrices();await checkWsFeatures();await click('#language');
   await click('#back');await click('[data-action="go:tt"]');
 }
 // WhatsApp summary and the single aggregate status indicator.
 wsRatingFixture={reviews:[{id:'fixture-review',displayName:'Upgrade Tester',packageId:'monthly',rating:5,comment:'Original review',createdAt:'2026-12-20T10:00:00.000Z',packageUpgradedAt:Date.UTC(2026,11,30,18)}],average:4.6,total:17,more:false};
 wsMonitorFixture={online:true,bots:{trial:'online',lifetime:'online'},processing:0,today:7,total:45,todayComplete:true};
 await page.goto(origin+'/?page=ws');
 await page.locator('.ws-summary-score').filter({hasText:'4.6 / 5'}).waitFor();
 await page.locator('.ws-monitor-indicator.is-online').waitFor();
 assert.equal(await page.locator('.ws-monitor-indicator').count(),1);
 assert.notEqual(await page.locator('.ws-monitor-indicator').evaluate(el=>getComputedStyle(el).boxShadow),'none');
 assert.equal(await page.locator('.ws-monitor-indicator').evaluate(el=>getComputedStyle(el).animationName),'none');
 assert.equal(await page.locator('.ws-summary-count').innerText(),'17 reviews');
 await page.locator('.ws-review-card').filter({hasText:'Upgrade Tester'}).waitFor();
 await waitText('.ws-review-card','20 Dec 2026');
 await waitText('.ws-review-upgrade-date','Upgraded 31 Dec 2026');
 const fills=()=>page.locator('.ws-summary-star-clip').evaluateAll(nodes=>nodes.map(el=>el.getAttribute('width')));
 assert.deepEqual(await fills(),['24.000','24.000','24.000','24.000','14.400']);
 assert.equal(await page.locator('.ws-summary-star-gold').first().evaluate(el=>getComputedStyle(el).fill),'rgb(255, 215, 0)');
 assert.equal(await page.locator('.ws-summary-star-gold').first().evaluate(el=>getComputedStyle(el).animationName),'none');
 for(const width of [320,390,768,1440]){
   await page.setViewportSize({width,height:844});await noOverflow();
   assert.ok(await page.locator('.ws-summary-stars').evaluate(el=>{
     const r=el.getBoundingClientRect(),c=el.closest('section').getBoundingClientRect();
     return r.left>=c.left&&r.right<=c.right;
   }));
 }
 await page.emulateMedia({reducedMotion:'no-preference'});
 assert.equal(await page.locator('.ws-summary-star-gold').first().evaluate(el=>getComputedStyle(el).animationName),'ws-summary-shimmer');
 const pulse=await page.locator('.ws-monitor-indicator').evaluate(el=>{
   const style=getComputedStyle(el);
   return {name:style.animationName, duration:style.animationDuration, iterations:style.animationIterationCount};
 });
 assert.deepEqual(pulse,{name:'ws-monitor-breathe',duration:'2.8s',iterations:'infinite'});
 assert.ok(await page.locator('.ws-monitor-indicator').evaluate(el=>{
   const animation=el.getAnimations().find(a=>a.animationName==='ws-monitor-breathe');
   if(!animation)return false;
   animation.pause();
   animation.currentTime=0;
   const bright=getComputedStyle(el).boxShadow;
   animation.currentTime=1400;
   const dim=getComputedStyle(el).boxShadow;
   animation.play();
   return bright!==dim;
 }),'online indicator must actually glow and dim');
 await page.emulateMedia({reducedMotion:'reduce'});
 wsRatingFixture={reviews:[],average:null,total:0,more:false};
 await page.locator('[data-review-rating]').selectOption('1');
 await page.locator('.ws-summary-score').filter({hasText:'— / 5'}).waitFor();
 assert.deepEqual(await fills(),Array(5).fill('0.000'));
 wsRatingFixture={reviews:[],average:5,total:17,more:false};
 await click('#language');
 await waitText('.ws-summary-count','17 ulasan');
 assert.deepEqual(await fills(),Array(5).fill('24.000'));
 await click('#language');
 // Language toggles reconnect the monitor. Wait for its real HTTP fallback
 // before closing the WS page, rather than aborting a just-started request
 // during WebKit document replacement. Keep the subsequent direct WS load.
 await page.locator('.ws-monitor-indicator.is-online').waitFor();
 await click('#back');
 assert.equal(sseClients.size,0);
 wsRatingFixture=null;wsMonitorFixture=null;
 await page.goto(origin+'/?page=ws');
 await page.locator('.ws-monitor-indicator.is-partial').waitFor();
 assert.equal(await page.locator('.ws-monitor-indicator').count(),1);
 assert.equal(await page.locator('.ws-monitor-indicator').evaluate(el=>getComputedStyle(el).boxShadow),'none');
 await page.emulateMedia({reducedMotion:'no-preference'});
 assert.equal(await page.locator('.ws-monitor-indicator').evaluate(el=>getComputedStyle(el).animationName),'none');
 await page.emulateMedia({reducedMotion:'reduce'});
 // Exercise the real EventSource transport and in-place DOM updates.
 sseEnabled=true;
 sseFixture={online:true,bots:{trial:'online',lifetime:'online'},processing:1,today:7,total:45,todayComplete:true};
 await click('#back');
 assert.equal(sseClients.size,0);
 const beforeSsePolls=calls.filter(x=>x[0]==='/api/hd/monitor/ws').length;
 await page.goto(origin+'/?page=ws');
 await page.locator('.ws-monitor-indicator.is-online').waitFor();
 await page.locator('#liveMonitor .stats strong').first().filter({hasText:'1'}).waitFor();
 assert.equal(sseClients.size,1);
 await page.locator('.ws-monitor-indicator').evaluate(el=>el.dataset.fixtureIdentity='preserved');
 sseFixture={...sseFixture,processing:0,today:8,total:46};
 for(const res of sseClients)res.write(sseFrame(sseFixture));
 await page.locator('#liveMonitor .stats strong').first().filter({hasText:'0'}).waitFor();
 assert.deepEqual(await page.locator('#liveMonitor .stats strong').allTextContents(),['0','8','46']);
 assert.equal(await page.locator('.ws-monitor-indicator').getAttribute('data-fixture-identity'),'preserved');
 assert.equal(calls.filter(x=>x[0]==='/api/hd/monitor/ws').length,beforeSsePolls);
 // Force a dropped connection. Polling must resume without another DOM node.
 sseEnabled=false;
 wsMonitorFixture={...sseFixture,processing:2};
 // Close the SSE response with EOF: EventSource must still recover from a
 // disconnected stream, without an artificial socket-reset CORS error in WebKit.
 for(const res of sseClients)res.end();
 await page.locator('#liveMonitor .stats strong').first().filter({hasText:'2'}).waitFor();
 assert.equal(await page.locator('.ws-monitor-indicator').getAttribute('data-fixture-identity'),'preserved');
 wsMonitorFixture=null;
 await click('#back');
 assert.equal(sseClients.size,0);
 // Deep link opens the correct page/form but preview and scripted input do not acknowledge it.
 for(const width of [390,1440]){
   await page.setViewportSize({width,height:844});
   await page.goto(origin+'/#ws-review='+reviewToken);
   await page.locator('#live-reviews .review-form').waitFor();
   await waitText('#live-reviews .review-form','Monthly User');
   assert.equal(await page.evaluate(()=>location.hash),'');
   assert.equal(await page.evaluate(()=>document.body.dataset.page),'ws');
   await page.waitForFunction(()=>{
     const r=document.querySelector('#live-reviews [data-review-action]').getBoundingClientRect();
     return r.bottom>0&&r.top<innerHeight;
   });
   const before=reviewOpened;
   await page.locator('.review-form input[name="displayName"]').dispatchEvent('pointerdown');
   assert.equal(reviewOpened,before);
   await Promise.all([
     page.waitForResponse(resp=>resp.url().endsWith('/api/ws/reviews/opened')),
     page.locator('.review-form input[name="displayName"]').click()
   ]);
   assert.equal(reviewOpened,before+1);
   await page.locator('.review-form .review-stars label').filter({hasText:'5 ★'}).click();
   assert.ok(await page.locator('.review-form input[name="rating"][value="5"]').isChecked());
   await click('.review-form button[type="submit"]');
   await waitText('#live-reviews [data-review-action]','Review saved.');
   await noOverflow();
   // Wait for the monitor's mocked SSE failure and successful poll to
   // complete before leaving the document. WebKit may otherwise report a
   // CORS/access-control console exception for an intercepted request
   // cancelled by hard navigation. Exercise normal SPA cleanup instead.
   await page.locator('.ws-monitor-indicator.is-partial').waitFor();
   await click('#back');
   assert.equal(await page.locator('body').getAttribute('data-page'),'home');
   assert.equal(sseClients.size,0);
 }
 assert.equal(reviewSubmitted,2);
 // TT local live monitor reuses SSE, in-place DOM changes and cached HTTP fallback.
 ttMonitorFixture={online:true,scope:'local',processing:1,today:7,total:45};ttSseEnabled=true;
 await page.goto(origin+'/');await click('[data-action="go:tt"]');
 await page.locator('#liveMonitor').filter({hasText:/Active local sessions|Sesi tempatan aktif/}).waitFor();
 await page.waitForFunction(()=>document.querySelector('#liveMonitor .stats strong')?.textContent==='1');
 for(let i=0;i<50&&ttSseClients.size!==1;i++)await new Promise(r=>setTimeout(r,100));
 assert.equal(ttSseClients.size,1);
 await page.evaluate(()=>{window.__ttMonitorNode=document.querySelector('#liveMonitor .stats strong')});
 ttMonitorFixture={...ttMonitorFixture,processing:0,today:8,total:46};
 for(const res of ttSseClients)res.write(sseFrame(ttMonitorFixture));
 await page.waitForFunction(()=>[...document.querySelectorAll('#liveMonitor .stats strong')].map(x=>x.textContent).join(',')==='0,8,46');
 assert.ok(await page.evaluate(()=>window.__ttMonitorNode===document.querySelector('#liveMonitor .stats strong')));
 ttSseEnabled=false;ttMonitorFixture={...ttMonitorFixture,processing:2};
 for(const res of ttSseClients)res.end();
 await page.waitForFunction(()=>document.querySelector('#liveMonitor .stats strong')?.textContent==='2');
 await click('#back');
 assert.equal(ttSseClients.size,0);
 ttMonitorFixture=null;

 // Client-engine staging flow (maintenance is still mocked OFF).
 await page.goto(origin+'/');await page.setViewportSize({width:390,height:844});await click('[data-action="go:tt"]');
 // The real worker must load and reject malformed input on both browser engines.
 const local=await page.evaluate(()=>new Promise((resolve,reject)=>{const worker=new Worker('/client-engine/worker.mjs',{type:'module'});const timer=setTimeout(()=>{worker.terminate();reject(Error('worker timeout'))},10000);worker.onerror=()=>{clearTimeout(timer);worker.terminate();reject(Error('worker load failed'))};worker.onmessage=e=>{clearTimeout(timer);worker.terminate();resolve(e.data)};worker.postMessage({type:'inspect',file:new Blob(['invalid'])})}));
 assert.equal(local.type,'capabilities');assert.equal(local.capabilities.original,false);assert.equal(local.capabilities.hdr,false);assert.deepEqual(local.capabilities.resolutions,[]);
 // Simulated capability result: unsupported methods lock, no upload fallback.
 account={email:'test@example.invalid',now:Date.now(),processing:true,localProcessing:true,usage:{plan:'trial',remaining:3,resetAt:null}};
 await page.addInitScript(()=>{const NativeWorker=window.Worker;window.Worker=class extends NativeWorker{postMessage(data,...rest){if(data.type==='inspect'){setTimeout(()=>this.onmessage?.({data:{type:'capabilities',capabilities:{original:true,optimized:false,hdr:false,resolutions:['720p']}}}),0);return}super.postMessage(data,...rest)}}});
 await page.reload();await click('[data-action="go:tt"]');await waitText('#usage','3/3');await page.locator('#videoFile').setInputFiles(sample);
 await page.locator('[data-action="startJob"]:enabled').waitFor();
 assert.equal(await page.locator('[data-action="method:hdr"]').isDisabled(),true);
 assert.equal(await page.locator('input[value="optimized"]').isDisabled(),true);
 // Late preview metadata must not undo the local capability lock.
 await page.evaluate(()=>renderMediaDetails());
 assert.equal(await page.locator('input[value="optimized"]').isDisabled(),true);
 await click('[data-action="method:resolution"]');
 assert.equal(await page.locator('#target option[value="1080p"]').evaluate(x=>x.disabled),true);
 assert.equal(await page.locator('#target').inputValue(),'720p');
 const prior=calls.filter(r=>r[0]==='/api/hd/process').length;
 await click('[data-action="startJob"]');await waitText('#jobPanel','Processing Failed');
 assert.ok(calls.some(r=>r[0]==='/api/hd/local-authorize'));
 assert.equal(calls.filter(r=>r[0]==='/api/hd/process').length,prior,'no upload fallback');
 // Simulated successful validated worker output: server acknowledgement is
 // required before exposing the Blob download (no actual media upload).
 allowLocal=true;settleFailures=3;authorizeFailures=1;
 await page.addInitScript(()=>{const NativeWorker=window.Worker;window.Worker=class extends NativeWorker{postMessage(data,...rest){if(data.type==='process'){setTimeout(()=>this.onmessage?.({data:{type:'done',output:new Blob(['validated-fixture'],{type:'video/mp4'})}}),0);return}super.postMessage(data,...rest)}}});
 await page.reload();await click('[data-action="go:tt"]');await waitText('#usage','3/3');
 await page.locator('#videoFile').setInputFiles(sample);await page.locator('[data-action="startJob"]:enabled').waitFor();
 const authBefore=calls.filter(r=>r[0]==='/api/hd/local-authorize').length;
 await click('[data-action="startJob"]');await waitText('#jobPanel','Usage confirmation pending');
 assert.equal(await page.locator('#jobOutput a').count(),0);
 await click('[data-action="retryJob"]');await page.locator('#jobOutput a[href^="blob:"]').waitFor();
 assert.equal(settlements.length,4);assert.ok(settlements.every(x=>x.outcome==='success'&&x.token==='test-permit'&&x.id===settlements[0].id));
 assert.equal(calls.filter(r=>r[0]==='/api/hd/local-authorize').length,authBefore+2);
 assert.deepEqual(authorizations.at(-2),authorizations.at(-1),'ambiguous authorization retries reuse the same job UUID');
 assert.equal(calls.filter(r=>r[0]==='/api/hd/process').length,prior);
 // Verify the actual notice, not a mock of its HTML or styling.
 await page.goto(origin+'/');
 assert.equal(await page.locator('.smart-browser-notice').count(),0,'regular browsers must not see the warning');
 // Use a captured iOS TikTok UA with a Safari token and no ByteDance marker.
 await page.addInitScript(ua=>{
   Object.defineProperty(navigator,'userAgent',{value:ua,configurable:true});
   Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{window.__noticeCopy=value}},configurable:true});
 },fixtureUA('Captured TikTok iOS 18 without ByteDance marker'));
 await page.goto(origin+'/');
 const notice=page.locator('.smart-browser-notice');
 await notice.waitFor();
 assert.match(await notice.locator('.browser-notice-title').innerText(),/IMPORTANT NOTICE/);
 assert.equal(await notice.locator('.browser-notice-instruction').innerText(),'Tap ••• → Open in browser');
 for(const width of [320,390,768,1440]){
   await page.setViewportSize({width,height:844});
   const actual=await notice.evaluate(el=>{
     const size=selector=>getComputedStyle(el.querySelector(selector)).fontSize;
     return {title:size('.browser-notice-title'),body:size('p'),instruction:size('.browser-notice-instruction'),
       border:getComputedStyle(el).borderTopColor,motion:getComputedStyle(el,'::after').animationName,
       buttonHeight:el.querySelector('button').getBoundingClientRect().height,overflow:el.scrollWidth>el.clientWidth+1};
   });
   assert.deepEqual([actual.title,actual.body,actual.instruction],['24px','18px','16px']);
   assert.equal(actual.border,'rgb(255, 102, 107)');
   assert.equal(actual.motion,'none');
   assert.ok(actual.buttonHeight>=44&&!actual.overflow, 'notice at '+width+'px: '+JSON.stringify(actual));
   await noOverflow();
 }
 await page.emulateMedia({reducedMotion:'no-preference'});
 assert.equal(await notice.evaluate(el=>getComputedStyle(el,'::after').animationName),'browser-notice-breathe');
 await page.emulateMedia({reducedMotion:'reduce'});
 await notice.getByRole('button',{name:'Copy Link'}).click();
 await page.waitForFunction(()=>window.__noticeCopy==='https://jerunghd.com/');
 await click('#language');
 assert.match(await notice.locator('.browser-notice-title').innerText(),/NOTIS PENTING/);
 assert.equal(await notice.locator('.browser-notice-instruction').innerText(),'Tekan ••• → Open in browser');
 await noOverflow();
 await click('#language');
 // The real monitor transport was tested above. Audit mode here still renders
 // the actual notice and navigation but avoids unrelated network races.
 await page.goto(origin+'/?page=ws&ref=fixture&audit=1');
 await notice.waitFor();
 // The existing referral routing takes precedence; verify the resulting page and referral are copied.
 const currentPage=await page.evaluate(()=>document.body.dataset.page);
 await notice.getByRole('button',{name:'Copy Link'}).click();
 await page.waitForFunction(expected=>window.__noticeCopy===expected,'https://jerunghd.com/?page='+currentPage+'&ref=fixture');
 // Restore shipped maintenance mode (the earlier functional demo mocked it OFF).
 await page.unroute('**/maintenance.js?*');
 await page.setViewportSize({width:390,height:844});
 await page.goto(origin+'/?page=tt&audit=1');
 await notice.waitFor();
 assert.equal(await page.locator('#tt-maintenance-notice').count(),1);
 assert.equal(await notice.evaluate(el=>el.inert || el.classList.contains('tt-maintenance-locked')),false);
 assert.equal(await notice.evaluate(el=>getComputedStyle(el).zIndex),'11');
 assert.equal(await page.locator('#app').evaluate(el=>getComputedStyle(el).zIndex),'auto');
 assert.ok(await notice.getByRole('button',{name:'Copy Link'}).isEnabled());
 await notice.getByRole('button',{name:'Copy Link'}).click();
 await page.waitForFunction(()=>window.__noticeCopy==='https://jerunghd.com/?page=tt');
 await click('[data-action="go:checker"]');
 assert.equal(await page.locator('#tt-maintenance-notice').count(),0);
 assert.equal(await notice.count(),1);
 await notice.getByRole('button',{name:'Copy Link'}).click();
 await page.waitForFunction(()=>window.__noticeCopy==='https://jerunghd.com/?page=checker');
 // Copy Link must open Checker directly and preserve referral data.
 await page.goto(origin+'/?page=checker&ref=fixture');
 assert.equal(await page.locator('body').getAttribute('data-page'),'checker');
 await notice.getByRole('button',{name:'Copy Link'}).click();
 await page.waitForFunction(()=>window.__noticeCopy==='https://jerunghd.com/?page=checker&ref=fixture');
 await page.goto(origin+'/?audit=1');
 await click('[data-action="go:ws"]');
 assert.equal(await page.locator('body').getAttribute('data-page'),'ws');
 assert.equal(await notice.count(),1);
 await notice.getByRole('button',{name:'Copy Link'}).click();
 await page.waitForFunction(()=>window.__noticeCopy==='https://jerunghd.com/?page=ws');
 await click('#back');
 // Exercise real rendering without extra network loads. Each language toggle
 // performs a full public-page rerender with a different UA fixture.
 for(const [name,expected] of [
   ['Synthetic regression: trill alone','TikTok In-App Browser.'],
   ['Captured TikTok Android','TikTok In-App Browser.'],
   ['Generic iOS WKWebView','browser dalam aplikasi.'],
   ['iOS Safari',null],
   ['Chrome iOS',null]
 ]){
   await page.evaluate(ua=>Object.defineProperty(navigator,'userAgent',{value:ua,configurable:true}),fixtureUA(name));
   // Always verify in Malay, then reset to English for the next case.
   await click('#language');
   if(expected){
     assert.equal(await notice.count(),1);
     assert.match(await notice.locator('p').innerText(),new RegExp(expected.replace(/[.]/g,'\\.')));
   }else{
     assert.equal(await notice.count(),0,name+' must not show the warning');
   }
   await click('#language');
 }
 console.log(browserName+': passed global TikTok and generic WebView warning, real UA fixtures, standalone exclusions, maintenance, checker deep link, languages, clipboard, reduced motion and responsive checks');

 assert.deepEqual(errors,[]);
 console.log(browserName+': passed responsive layout, reduced motion, navigation, live API wiring, packages, tutorial, metadata, processing success/retry/download, guide, checkout and checker smoke tests');
 }finally{await browser.close();server.close()}
}
run().catch(e=>{console.error(e);server.close();process.exitCode=1});
