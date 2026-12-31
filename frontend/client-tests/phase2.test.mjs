import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
const dir=await mkdtemp(join(tmpdir(),'jerung-phase2-'));execFileSync(process.execPath,['frontend/client-build.mjs',dir]);
const {adaptiveBitrateV1}=await import(join(dir,'bitrate.mjs'));
const {StereoResampler}=await import(join(dir,'resample.mjs'));
const {hdrPixel,pqEncode,planarTransform,PQ}=await import(join(dir,'color.mjs'));
const {inspectPacket,staticSEI,compareStatic}=await import(join(dir,'hevc-metadata.mjs'));
const {sampleSpool}=await import(join(dir,'spool.mjs'));
const {memoryWriter}=await import(join(dir,'nova.mjs'));
test('Adaptive V1 policy preserves existing bitrate calculation exactly',()=>{
 for(const inputRate of [200000,2000000,30000000,80000000])for(const fps of [30,60,120])for(const depth of [8,10])for(const optimized of [false,true]){
  const inputPixels=1920*1080,outputPixels=3840*2160;
  const factor=Math.min(1.8,Math.max(.75,Math.sqrt(inputRate/(inputPixels*fps)/.12)));
  const base=outputPixels*fps*(fps>=50?.095:.12)*factor*(depth===10?1.25:1);
  assert.equal(adaptiveBitrateV1({inputRate,inputPixels,outputPixels,fps,depth,optimized}),Math.round(Math.max(250000,optimized?Math.min(inputRate,Math.max(inputRate*.60,base)):base)));
 }
});
test('AAC resampler exact rational duration, continuity, stereo separation and bounded block independence',()=>{
 const n=44100,left=Float32Array.from({length:n},(_,i)=>Math.sin(i*2*Math.PI*440/44100)*.5),right=Float32Array.from(left,x=>-x);
 function run(block){const r=new StereoResampler(),out=[],emit=(l,r)=>{assert.ok(Math.abs(l+r)<1e-7);out.push(l)};for(let i=0;i<n;i+=block)r.push(left.subarray(i,i+block),right.subarray(i,i+block),emit);r.finish(emit);return out}
 const a=run(1024),b=run(731);assert.equal(a.length,48000);assert.deepEqual(a,b);
 const rms=Math.sqrt(a.slice(32,-32).reduce((s,x,i)=>s+(x-.5*Math.sin((i+32)*2*Math.PI*440/48000))**2,0)/(a.length-64));assert.ok(rms<.001);
 console.log(JSON.stringify({resampledFrames:a.length,pcmRmsError:rms}));
});
test('BT709 SDR actual PQ conversion: black, white, colored patches and HLG reference white',()=>{
 const sdr={primaries:'bt709',transfer:'bt709',matrix:'bt709',fullRange:false,depth:8};
 assert.ok(Math.abs(pqEncode(100)-.508078)<1e-5);assert.ok(Math.abs(pqEncode(1000)-.751827)<1e-5);
 assert.ok(hdrPixel(0,0,0,sdr)[0]<.001);assert.ok(Math.abs(hdrPixel(1,0,0,sdr)[0]-pqEncode(203))<.001);
 assert.ok(hdrPixel(.2126,-.114572,.5,sdr)[2]>.05);
 const hlg={...PQ,transfer:'hlg'};assert.ok(Math.abs(hdrPixel(1,0,0,hlg)[0]-pqEncode(1000))<.001);
 const plane=(arr,w,h)=>({data:Uint8Array.from(arr),stride:w,width:w,height:h,offset:0,step:1});
 const result=planarTransform([plane([16,235,16,235],2,2),plane([128],1,1),plane([128],1,1)],2,2,sdr,PQ);
 assert.deepEqual([...result],[64,Math.round(64+pqEncode(203)*876),64,Math.round(64+pqEncode(203)*876),512,512]);
 const p10=(arr,w,h)=>({data:Uint16Array.from(arr),stride:w,width:w,height:h,offset:0,step:1});
 const hdr=planarTransform([p10([64,940,64,940],2,2),p10([512],1,1),p10([512],1,1)],4,4,PQ,PQ);assert.equal(hdr.length,24);assert.equal(hdr[0],64);assert.equal(hdr[3],940);assert.ok(hdr.slice(16).every(n=>n===512));
});
test('Static HDR SEI round trip and dynamic metadata fail closed',()=>{
 const a=new Map([[137,Uint8Array.from({length:24},(_,i)=>i)],[144,Uint8Array.of(0,0,1,2)]]),b=new Map();
 inspectPacket(staticSEI(a,4),4,true,b);assert.deepEqual(a,b);compareStatic(a,b);
 const dynamic=Uint8Array.of(0,0,0,6,78,1,4,1,181,128);assert.throws(()=>inspectPacket(dynamic,4,true,new Map()),/dynamic metadata/);
 assert.throws(()=>compareStatic(new Map(),b),/mastering metadata/);
});
test('Encoded spool preserves byte/offset mapping, bounded memory failure',async()=>{
 const spool=sampleSpool(await memoryWriter(10));spool.push(Uint8Array.of(1,2));spool.push(Uint8Array.of(3));const samples=await spool.finish();assert.equal(samples[1].offset,2);assert.deepEqual([...new Uint8Array(await samples[0].blob.arrayBuffer())],[1,2]);
 const small=sampleSpool(await memoryWriter(1));small.push(Uint8Array.of(1,2));await assert.rejects(small.finish(),/OPFS required/);await small.abort();
});
test.after(()=>rm(dir,{recursive:true,force:true}));
