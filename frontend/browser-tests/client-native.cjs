// Real WebCodecs smoke/benchmark on actual runner capabilities. Unsupported
// operations are explicitly recorded (not represented as successful encodes).
const assert=require('node:assert/strict');
const {mkdtemp,readFile,writeFile,rm}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join,resolve,extname}=require('node:path');
const {execFileSync,spawnSync}=require('node:child_process');
const {createServer}=require('node:http');
const {once}=require('node:events');
const {chromium,webkit}=require('playwright');
const root=resolve(__dirname,'../dist'),name=process.env.OCEAN_BROWSER||'chromium';
const ff=(args)=>execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y',...args],{maxBuffer:32*1024*1024});
const probe=(f,stream)=>JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams',stream,'-show_packets','-show_data_hash','sha256','-show_entries','packet=pts,dts,duration,data_hash','-of','json',f])).packets;
(async()=>{
 const dir=await mkdtemp(join(tmpdir(),'jerung-native-'));let browser,server;
 try{
  for(const rate of [44100,48000]){
   const raw=join(dir,'raw'+rate+'.mp4'),path=join(dir,'source'+rate+'.mp4');
   ff(['-f','lavfi','-i','testsrc2=s=320x240:r=30','-f','lavfi','-i','sine=frequency=440:sample_rate='+rate,'-t','0.5','-c:v','libx264','-threads','2','-pix_fmt','yuv420p','-preset','ultrafast','-x264-params','colorprim=bt709:transfer=bt709:colormatrix=bt709','-c:a','aac','-ac','2',raw]);
   ff(['-i',raw,'-map','0','-c','copy','-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709','-movflags','+faststart+write_colr',path]);
  }
  server=createServer(async(req,res)=>{try{const p=new URL(req.url,'http://localhost').pathname;if(p==='/'){res.writeHead(200,{'Content-Type':'text/html'});return res.end('<html><body>Native test</body></html>')}const local=p.startsWith('/sample/')?resolve(dir,'.'+p.slice(7)):resolve(root,'.'+p);if(!local.startsWith(root+'/')&&!local.startsWith(dir+'/'))throw Error('path');res.writeHead(200,{'Content-Type':extname(local)==='.mjs'?'text/javascript':'video/mp4'});res.end(await readFile(local))}catch{res.writeHead(404);res.end()}});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  browser=await(name==='webkit'?webkit:chromium).launch(name==='chromium'&&process.env.OCEAN_CHROMIUM?{executablePath:process.env.OCEAN_CHROMIUM,args:['--no-sandbox']}:{});const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port);
  const result=await page.evaluate(async()=>{
   const n=await import('/client-engine/nova.mjs'),c=await import('/client-engine/codecs.mjs'),t=await import('/client-engine/transform.mjs'),color=await import('/client-engine/color.mjs');
   const s44=await(await fetch('/sample/source44100.mp4')).blob(),s48=await(await fetch('/sample/source48000.mp4')).blob();
   const [v,a]= (await n.readMovie(s44)).tracks,cap=await c.inspectCapabilities(s48,{method:'jerung',codecMode:'original',target:'1080p'});
   const results={cap,decoder:typeof VideoDecoder!=='undefined'&&await c.probeVideoInput(v),aac:typeof AudioEncoder!=='undefined'&&typeof AudioDecoder!=='undefined'&&await c.probeAudio(c.audioConfig(a.entry[0],a.scale),new Uint8Array(await a.samples[0].blob.arrayBuffer()))&&await c.probeAudioEncode(a),operations:[],outputs:[]};
   const encode=async blob=>{const u=new Uint8Array(await blob.arrayBuffer());let s='';for(let p=0;p<u.length;p+=32768)s+=String.fromCharCode(...u.subarray(p,p+32768));return btoa(s)};
   if(results.aac){const start=performance.now(),aux=await c.normalizeAAC(a);const out=await n.buildNova(s44,await n.memoryWriter(),{auxiliary:aux});if(cap.original)await c.validateDecode(out);results.outputs.push({operation:'AAC44',ms:performance.now()-start,bytes:out.size,data:await encode(out)})}
   if(cap.original){const start=performance.now(),out=await n.buildNova(s48,await n.memoryWriter());await c.validateDecode(out);results.outputs.push({operation:'Original48',ms:performance.now()-start,bytes:out.size,data:await encode(out)})}
   for(const [operation,target] of [['optimized',undefined],['resolution','720p'],['hdr',undefined]]){
    const supported=results.decoder&&await t.canTransform(v,operation,target);
    results.operations.push({operation,supported});if(!supported)continue;
    if(operation==='resolution'){
     const src=(await n.readMovie(s48)).tracks[0],plan=t.transformPlan(src,operation,target),data={};
     let first=true;await c.decodeVideo(src,async f=>{if(!first)return;first=false;
      async function raw(frame){const bytes=new ArrayBuffer(frame.allocationSize()),layout=await frame.copyTo(bytes);return {format:frame.format,width:frame.displayWidth,height:frame.displayHeight,layout,payload:await encode(new Blob([bytes]))}}
      data.source=await raw(f);
      const resized=await color.convertFrame(f,plan.config.width,plan.config.height,plan.input,plan.output,33333);try{data.scaled=await raw(resized)}finally{resized.close()}
     });results.resizeDiagnostic=data;
    }
    const start=performance.now(),base=await t.transformVideo(s48,await n.memoryWriter(),await n.memoryWriter(),operation,target),out=await n.buildNova(base,await n.memoryWriter());if(cap.original)await c.validateDecode(out);
    results.outputs.push({operation,ms:performance.now()-start,bytes:out.size,data:await encode(out)});
   }
   return results;
  });
  if(result.resizeDiagnostic){
   const d=result.resizeDiagnostic;
   for(const [label,f] of Object.entries(d)){
    const raw=Buffer.from(f.payload,'base64'),plane=f.layout[0],values=[];
    for(let j=0;j<4;j++){const x=Math.floor(f.width*(j%2?.75:.25)),y=Math.floor(f.height*(j>=2?.75:.25));values.push(raw[plane.offset+y*plane.stride+x])}
    console.log(JSON.stringify({browser:name,stage:label,format:f.format,layout:f.layout,values}));
    // Repack exactly as tightly packed yuv420p/nv12 for independent FFmpeg reference.
    const parts=[];for(let i=0;i<f.layout.length;i++){const pl=f.layout[i],w=i&&f.format==='I420'?f.width/2:f.width,h=i?f.height/2:f.height;for(let y=0;y<h;y++)parts.push(raw.subarray(pl.offset+y*pl.stride,pl.offset+y*pl.stride+w))}
    const path=join(dir,label+'.raw');await writeFile(path,Buffer.concat(parts));
    const metric=spawnSync('ffmpeg',['-v','info','-i',join(dir,'source48000.mp4'),'-pixel_format',f.format==='NV12'?'nv12':'yuv420p','-video_size',f.width+'x'+f.height,'-f','rawvideo','-i',path,'-lavfi',`[0:v]scale=${f.width}:${f.height}:flags=bilinear,setsar=1[ref];[ref][1:v]ssim`,'-frames:v','1','-f','null','-'],{encoding:'utf8'});
    console.log(JSON.stringify({browser:name,stage:label,rawSSIM:metric.stderr.match(/All:([0-9.]+)/)?.[1]??null}));
   }
   delete result.resizeDiagnostic;
  }
  for(const item of result.outputs){
   const out=join(dir,item.operation+'.mp4');await writeFile(out,Buffer.from(item.data,'base64'));delete item.data;
   ff(['-xerror','-i',out,'-map','0:v','-map','0:a','-f','null','-']);
   const src=join(dir,item.operation==='AAC44'?'source44100.mp4':'source48000.mp4');assert.deepEqual(probe(src,'a:0'),probe(out,'a:0'));
   if(['AAC44','Original48'].includes(item.operation))assert.deepEqual(probe(src,'v:0'),probe(out,'v:0'));
   else{
    const stream=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_streams','-of','json',out])).streams[0];assert.equal(stream.codec_name,'hevc');
    assert.equal(Number(stream.nb_frames),Number(JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_streams','-of','json',src])).streams[0].nb_frames));
    if(item.operation==='hdr'){assert.equal(stream.profile,'Main 10');assert.equal(stream.color_transfer,'smpte2084');assert.equal(stream.color_primaries,'bt2020');assert.equal(stream.color_space,'bt2020nc')}
    else{const metric=spawnSync('ffmpeg',['-v','info','-i',src,'-i',out,'-lavfi',`[0:v]scale=${stream.width}:${stream.height}:flags=bilinear,setsar=1,setpts=PTS-STARTPTS[ref];[1:v]setsar=1,setpts=PTS-STARTPTS[dist];[ref][dist]ssim`,'-f','null','-'],{encoding:'utf8'});assert.equal(metric.status,0);const match=metric.stderr.match(/All:([0-9.]+)/);assert.ok(match,'SSIM missing');item.ssim=Number(match[1]);console.log(JSON.stringify({browser:name,operation:item.operation,ssim:item.ssim,metrics:metric.stderr.split('SSIM').at(-1).trim()}));assert.ok(item.ssim>=.90,'Synthetic SDR quality regression: '+item.operation+' SSIM '+item.ssim);}
   }
  }
  console.log(JSON.stringify({browser:name, ...result,note:'Unsupported native codec paths were not validated; not physical phone or TikTok testing'}));
 }finally{await browser?.close();server?.close();await rm(dir,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1});
