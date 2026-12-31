import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {performance} from 'node:perf_hooks';
const dir=await mkdtemp(join(tmpdir(),'jerung-client-test-'));
const run=(cmd,args)=>execFileSync(cmd,args,{maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe']});
run(process.execPath,['frontend/client-build.mjs',dir]);
const {buildNova,memoryWriter,readMovie,validateNova,TAIL,boxes}=await import(join(dir,'nova.mjs'));
const {audioConfig,videoConfig}=await import(join(dir,'codecs.mjs'));
const {planGPU}=await import(join(dir,'gpu.mjs'));
const ff=(args)=>run('ffmpeg',['-hide_banner','-loglevel','error','-y',...args]);
const probe=(p,stream)=>JSON.parse(run('ffprobe',['-v','error','-select_streams',stream,'-show_packets','-show_data_hash','sha256','-show_entries','packet=pts,dts,duration,data_hash','-of','json',p])).packets;
const input=(name,w,h,fps,codec,rate)=>{
 const p=join(dir,name+'.mp4');
 ff(['-f','lavfi','-i',`testsrc2=s=${w}x${h}:r=${fps}`,'-f','lavfi','-i',`sine=frequency=440:sample_rate=${rate}`,'-t','0.5','-c:v',codec,'-preset','ultrafast','-threads','2',...(codec==='libx265'?['-x265-params','pools=1:frame-threads=1:log-level=error']:[]),'-pix_fmt','yuv420p','-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709','-c:a','aac','-ac','2','-movflags','+faststart',p]);return p;
};
test('Nova V3.1 original: AVC 1080p30, HEVC 2K60, AVC 4K60 and HQ packet parity',async()=>{
 for(const [name,w,h,fps,codec] of [['1080-avc',1920,1080,30,'libx264'],['2k-hevc',2560,1440,60,'libx265'],['4k-avc',3840,2160,60,'libx264']]){
  const p=input(name,w,h,fps,codec,48000),file=new Blob([await readFile(p)]),start=performance.now();
  const result=await buildNova(file,await memoryWriter()),ms=performance.now()-start,out=join(dir,name+'-out.mp4');
  await writeFile(out,Buffer.from(await result.arrayBuffer()));
  ff(['-xerror','-i',out,'-map','0:v','-map','0:a','-f','null','-']);
  assert.deepEqual(probe(p,'v:0'),probe(out,'v:0'));assert.deepEqual(probe(p,'a:0'),probe(out,'a:0'));
  const m=await readMovie(result,true);assert.equal(m.tracks.length,4);assert.equal(m.tracks[2].samples.length,m.tracks[1].samples.length+17);assert.equal(audioConfig(m.tracks[2].entry[1],48000).description.length,8);assert.equal(videoConfig(m.tracks[0]).codedWidth,w);
  const hq=join(dir,name+'-hq.mp4'),hqStart=performance.now();run('python3',['video-engine/src/vague_nova.py',p,hq]);const hqMs=performance.now()-hqStart;const hqTracks=(await readMovie(new Blob([await readFile(hq)]),true)).tracks;
  assert.equal(hqTracks[2].samples.length,m.tracks[2].samples.length);
  assert.deepEqual(probe(hq,'v:0'),probe(out,'v:0'));
  console.log(JSON.stringify({name,inputBytes:file.size,outputBytes:result.size,clientPortMilliseconds:Math.round(ms),hqMilliseconds:Math.round(hqMs),hqBytes:(await readFile(hq)).length,nodeRSS:process.memoryUsage().rss,scope:'Node Blob writer + byte validation; not mobile/browser peak RAM or full decode'}));
 }
});
test('HEVC Main 10 1080p120 keeps packet timing and BT.2020/PQ container signaling',async()=>{
 const p=join(dir,'hdr120.mp4'),raw=join(dir,'hdr120-raw.mp4'),out=join(dir,'hdr120-out.mp4');
 ff(['-f','lavfi','-i','testsrc2=s=1920x1080:r=120','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','0.3','-c:v','libx265','-preset','ultrafast','-threads','2','-x265-params','pools=1:frame-threads=1:log-level=error:hdr10=1:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc','-pix_fmt','yuv420p10le','-color_primaries','bt2020','-color_trc','smpte2084','-colorspace','bt2020nc','-c:a','aac','-ac','2','-tag:v','hvc1','-movflags','+faststart',raw]);
 ff(['-i',raw,'-map','0','-c','copy','-color_primaries','bt2020','-color_trc','smpte2084','-colorspace','bt2020nc','-movflags','+faststart+write_colr',p]);
 const file=new Blob([await readFile(p)]),result=await buildNova(file,await memoryWriter());
 await writeFile(out,Buffer.from(await result.arrayBuffer()));ff(['-xerror','-i',out,'-map','0:v','-map','0:a','-f','null','-']);
 assert.equal((await readMovie(result,true)).tracks[0].samples.length,36);
 assert.deepEqual(probe(p,'v:0'),probe(out,'v:0'));
 const hdr=(await readMovie(result,true)).tracks[0];assert.equal(videoConfig(hdr).range,'unknown-or-hdr');
 const colr=boxes(hdr.entry[0].data.subarray(78)).find(b=>b.type==='colr');assert.ok(colr);assert.deepEqual([...colr.data.subarray(4,10)],[0,9,0,16,0,9]);
});
test('44.1 kHz original preserved; independently normalized 48 kHz auxiliary fixture',async()=>{
 const p=input('441',320,240,30,'libx264',44100),normalized=join(dir,'normalized.mp4');
 ff(['-i',p,'-map','0:v','-map','0:a','-c:v','copy','-c:a','aac','-ar','48000','-b:a','320k',normalized]);
 const file=new Blob([await readFile(p)]),a=(await readMovie(new Blob([await readFile(normalized)]))).tracks[1];
 await assert.rejects(buildNova(file,await memoryWriter()),/normalization required/);
 const result=await buildNova(file,await memoryWriter(),{auxiliary:{samples:a.samples,timing:a.timing,entry:a.entry[0]}});
 const out=join(dir,'441-out.mp4');await writeFile(out,Buffer.from(await result.arrayBuffer()));
 ff(['-xerror','-i',out,'-map','0:v','-map','0:a','-f','null','-']);
 assert.deepEqual(probe(p,'a:0'),probe(out,'a:0'));assert.equal((await readMovie(result,true)).tracks[1].scale,44100);
 assert.equal((await readMovie(result,true)).tracks[2].scale,48000);
});
test('malformed/fragmented data and corrupt output fail closed; GPU disabled',async()=>{
 const p=input('small',320,240,30,'libx264',48000),file=new Blob([await readFile(p)]);
 await assert.rejects(buildNova(new Blob(['bad']),await memoryWriter()));
 await assert.rejects(buildNova(file,await memoryWriter(10)),/OPFS required/);
 const result=await buildNova(file,await memoryWriter()),m=await readMovie(result,true),s=m.tracks[0].samples[0],raw=new Uint8Array(await result.arrayBuffer());raw[s.offset]^=1;
 await assert.rejects(validateNova(file,new Blob([raw])),/integrity mismatch/);
 assert.equal(planGPU({localSeconds:600,queueSeconds:1,gpuSeconds:2,inputBytes:1000,outputBytes:500,uploadBitsPerSecond:100000,downloadBitsPerSecond:100000},true).route,'local');
});
test.after(async()=>rm(dir,{recursive:true,force:true}));
