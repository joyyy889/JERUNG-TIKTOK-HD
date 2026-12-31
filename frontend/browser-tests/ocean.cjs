/* Exercise the shipped public UI against deterministic responses with the real API contract.
   No live account, payment, review or processing request is sent. */
const assert = require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const {createServer}=require('node:http');
const {resolve,extname}=require('node:path');
const {once}=require('node:events');
const {chromium,webkit}=require('playwright');
const root=resolve(__dirname,'../dist');
const sample=resolve(root,'assets/before.mp4');
const media={'html':'text/html','js':'text/javascript','mjs':'text/javascript','css':'text/css','jpg':'image/jpeg','mp4':'video/mp4','mp3':'audio/mpeg'};
const browserName=process.env.OCEAN_BROWSER||'chromium';
const server=createServer(async(req,res)=>{
  const path=new URL(req.url,'http://localhost').pathname;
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
 const calls=[];let account={login:'/auth/google'},fail=false,allowLocal=false,settleFailures=0;const settlements=[];
 const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
 const page=await context.newPage();const errors=[];page.on('pageerror',err=>errors.push(err.message));
 await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.origin!==origin){return route.abort();}
   if(!url.pathname.startsWith('/api/'))return route.continue();
   calls.push([url.pathname,route.request().method(),url.search]);
   const json=(obj,status=200)=>route.fulfill({json:obj,status});
   switch(url.pathname){
     case '/api/hd/account':return json(account);
     case '/api/hd/monitor/ws':case '/api/hd/monitor/tt':return json({online:true,processing:2,today:7,total:45});
     case '/api/hd/checker':return json({username:'test',stats:{views:10,likes:1,comments:1,shares:1,saves:1,engagement:30},technical:null});
     case '/api/hd/local-authorize':return allowLocal?json({token:'test-permit',expiresAt:Date.now()+60000}):json({},403);
     case '/api/hd/local-settle':{const body=route.request().postDataJSON();settlements.push(body);if(settleFailures>0){settleFailures--;return json({},503)}return json({state:body.outcome,replayed:false})}
     case '/api/hd/process':return route.fulfill({status:200,contentType:'application/x-ndjson',body:fail?'{"error":true}\n':'{"percent":42}\n{"download":"/download/fixture"}\n'});
     case '/api/hd/recipient':return json({recipient:'Test recipient',whatsapp:'60000000000',qr:'/assets/logo.jpg',revision:1,referral:'fixture'});
     case '/api/ws/reviews':case '/api/tt/reviews':return json({reviews:[],average:null,total:0,more:false});
     default:return json({},403);
   }
 });
 const click=(selector)=>page.locator(selector).click();
 const waitText=(selector,value)=>page.locator(selector).filter({hasText:value}).waitFor();
 async function noOverflow(){assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'horizontal overflow '+await page.evaluate(()=>document.documentElement.scrollWidth));}
 await page.goto(origin+'/');await page.locator('.ambient-ocean').waitFor();
 assert.equal(await page.locator('.jh-card').count(),2);
 await noOverflow();
 await page.waitForFunction(()=>window.JerungScenesV3.scenes.length===7);
 assert.equal(await page.locator('.ambient-bubble').count(),8);
 assert.ok(await page.evaluate(()=>document.body.classList.contains('ambient-still')));
 await click('[data-action="go:ws"]');
 await waitText('#liveMonitor','Online');
 assert.ok(await page.evaluate(()=>document.querySelector('.refined-product-hero').firstElementChild.classList.contains('comparison')));
 assert.equal(await page.locator('.package-trace').count(),4);
 await noOverflow();
 await click('[data-action="contact:Trial"]');
 assert.ok(await page.locator('#contact button:disabled').count()>0);
 await click('[data-action="cd:iOS"]');
 assert.equal(await page.locator('#contact a[href^="https://wa.me/"]').count(),3);
 await click('[data-action="closeContact"]');
 await click('[data-action="device:Android"]');
 await click('#watch-android');
 assert.ok(await page.locator('#ios-guide').evaluate(d=>d.open));
 assert.ok((await page.locator('#ios-guide video').getAttribute('src')).includes('Android'));
 await click('#ios-guide button');
 await click('#language'); await noOverflow();
 await click('#language');
 await click('#back'); await click('[data-action="go:tt"]');
 await page.locator('.google-button:enabled').waitFor();
 assert.ok(calls.some(r=>r[0]==='/api/hd/account'));
 assert.ok(calls.some(r=>r[0]==='/api/tt/reviews'));
 assert.equal(await page.locator('#ttActivation button').count(),2);
 await click('[data-action="contact:Monthly"]');await page.locator('#contact a').first().waitFor();
 await click('[data-action="closeContact"]');
 assert.ok(await page.locator('#postGuideDetails').count());
 assert.equal(await page.locator('#postGuideDetails li').count(),7);
 assert.ok(await page.locator('#postGuideDetails a[href*="tiktokstudio"]').count()>0);
 await noOverflow();
 // Signed-in account, actual endpoint dispatch and strict trial limits.
 account={email:'test@example.invalid',now:Date.now(),processing:true,codecOptimization:true,usage:{plan:'trial',remaining:3,resetAt:null}};
 await page.reload();await click('[data-action="go:tt"]');await waitText('#usage','3/3');
 await click('[data-action="method:resolution"]');
 assert.equal(await page.locator('#target option[value="2160p"]').evaluate(option=>option.disabled),true,'4K option must be disabled on Trial');
 await page.locator('#videoFile').setInputFiles(sample);
 await page.locator('#fileMetadata').filter({hasText:'Video Codec'}).waitFor();
 await page.locator('[data-action="startJob"]:enabled').waitFor();
 await click('[data-action="startJob"]');
 await page.locator('#jobOutput a[href$="/download/fixture"]').waitFor();
 assert.ok(await page.locator('#postGuideDetails').evaluate(d=>d.open));
 assert.ok(calls.some(r=>r[0]==='/api/hd/process'&&r[1]==='POST'&&r[2].includes('method=resolution')));
 await click('[data-action="resetJob"]');await page.locator('#videoFile').setInputFiles(sample);
 fail=true;await click('[data-action="startJob"]');await waitText('#jobPanel','Processing Failed');
 fail=false;await click('[data-action="retryJob"]');await page.locator('#jobOutput a').waitFor();
 await click('[data-action="resetJob"]');
 await click('[data-action="method:jerung"]');
 await page.locator('#videoFile').setInputFiles(sample);
 await page.locator('#fileMetadata').filter({hasText:'Video Bitrate'}).waitFor();
 assert.equal(await page.locator('input[name="codecMode"][value="original"]').isChecked(),true);
 await page.locator('input[name="codecMode"][value="optimized"]').check();
 await waitText('#codecModeStatus','lossy');
 await click('[data-action="startJob"]');
 await page.locator('#jobOutput a').waitFor();
 assert.ok(calls.some(r=>r[0]==='/api/hd/process'&&r[2].includes('codecMode=optimized')));
 await click('[data-action="resetJob"]');
 assert.equal(await page.locator('input[name="codecMode"][value="original"]').isChecked(),true);
 await click('[data-action="pay:Monthly"]');await waitText('#recipient','Test recipient');assert.ok(await page.locator('#payForm button:enabled').count());
 await click('[data-action="closePay"]');
 await click('[data-action="go:checker"]');await page.locator('#link').fill('https://www.tiktok.com/@test/video/123');await click('[data-action="check"]');await waitText('#results','@test');
 await click('#back');
 // Mobile / desktop alternate viewport and language, no horizontal overflow.
 for(const width of [320,768,1440]){
   await page.setViewportSize({width,height:900});await noOverflow();
   await click('#language');await noOverflow();await click('#language');await click('#back');
   await noOverflow();await click('[data-action="go:ws"]');await noOverflow();
   await click('#back');await click('[data-action="go:tt"]');
 }
 // The real worker must load and reject malformed input on both browser engines.
 const local=await page.evaluate(()=>new Promise((resolve,reject)=>{const worker=new Worker('/client-engine/worker.mjs',{type:'module'});const timer=setTimeout(()=>{worker.terminate();reject(Error('worker timeout'))},10000);worker.onerror=()=>{clearTimeout(timer);worker.terminate();reject(Error('worker load failed'))};worker.onmessage=e=>{clearTimeout(timer);worker.terminate();resolve(e.data)};worker.postMessage({type:'inspect',file:new Blob(['invalid'])})}));
 assert.equal(local.type,'capabilities');assert.equal(local.capabilities.original,false);assert.equal(local.capabilities.hdr,false);assert.deepEqual(local.capabilities.resolutions,[]);
 // Simulated capability result: unsupported methods lock, no upload fallback.
 account={email:'test@example.invalid',now:Date.now(),processing:true,codecOptimization:true,localProcessing:true,usage:{plan:'trial',remaining:3,resetAt:null}};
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
 allowLocal=true;settleFailures=3;
 await page.addInitScript(()=>{const NativeWorker=window.Worker;window.Worker=class extends NativeWorker{postMessage(data,...rest){if(data.type==='process'){setTimeout(()=>this.onmessage?.({data:{type:'done',output:new Blob(['validated-fixture'],{type:'video/mp4'})}}),0);return}super.postMessage(data,...rest)}}});
 await page.reload();await click('[data-action="go:tt"]');await waitText('#usage','3/3');
 await page.locator('#videoFile').setInputFiles(sample);await page.locator('[data-action="startJob"]:enabled').waitFor();
 const authBefore=calls.filter(r=>r[0]==='/api/hd/local-authorize').length;
 await click('[data-action="startJob"]');await waitText('#jobPanel','Usage confirmation pending');
 assert.equal(await page.locator('#jobOutput a').count(),0);
 await click('[data-action="retryJob"]');await page.locator('#jobOutput a[href^="blob:"]').waitFor();
 assert.equal(settlements.length,4);assert.ok(settlements.every(x=>x.outcome==='success'&&x.token==='test-permit'&&x.id===settlements[0].id));
 assert.equal(calls.filter(r=>r[0]==='/api/hd/local-authorize').length,authBefore+1);
 assert.equal(calls.filter(r=>r[0]==='/api/hd/process').length,prior);
 assert.deepEqual(errors,[]);
 console.log(browserName+': passed responsive layout, reduced motion, navigation, live API wiring, packages, tutorial, metadata, processing success/retry/download, guide, checkout and checker smoke tests');
 }finally{await browser.close();server.close()}
}
run().catch(e=>{console.error(e);server.close();process.exitCode=1});
