import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {optimizeVideo,run,probe} from '../src/optimizer.js';
import {codecAdvice,assertOptimizable} from '../src/codec-optimization.js';

test('advisor uses bitrate density, not a fixed reduction or automatic consent',()=>{
  const sample={codec:'h264',width:1920,height:1080,fps:60,duration:60};
  assert.equal(codecAdvice({...sample,bitrate:4000000}).recommend,false);
  assert.equal(codecAdvice({...sample,bitrate:40000000}).recommend,true);
  assert.notEqual(codecAdvice({...sample,bitrate:40000000}).crf,codecAdvice({...sample,bitrate:4000000}).crf);
  assert.equal(codecAdvice({...sample,codec:'hevc',bitrate:40000000}),null);
  assert.throws(()=>assertOptimizable({codec_name:'h264',pix_fmt:'yuv420p10le',color_transfer:'smpte2084'}),/Original/);
});

const available=['ffmpeg','ffprobe'].every(x=>spawnSync(x,['-version']).status===0)&&spawnSync('python3',['--version']).status===0;
test('explicit Optimized AVC converts once, HEVC remains intact, default Original and invalid modes fail safely',{skip:!available},async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'codec-mode-'));
 try {
  for (const codec of ['libx264','libx265']) {
   const input=path.join(dir,codec+'.mp4');
   await run('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=160x96:rate=60','-f','lavfi','-i','sine=sample_rate=44100',
    '-t','1.2','-c:v',codec,'-threads','2',...(codec==='libx265'?['-x265-params','pools=1:frame-threads=1']:[]),
    '-c:a','aac','-ac','2','-movflags','+faststart',input]);
   const original=await optimizeVideo(input,input+'-original.mp4');
   const optimized=await optimizeVideo(input,input+'-optimized.mp4',{codecMode:'optimized'});
   assert.equal(original.videoReencoded,false);
   assert.equal(original.outputVideoCodec,codec==='libx264'?'h264':'hevc');
   assert.equal(optimized.outputVideoCodec,'hevc');
   assert.equal(optimized.videoReencoded,codec==='libx264');
   assert.equal(optimized.patch.formulaVersion,3.1);
   assert.equal(optimized.integrity.localDecodePassed,true);
   assert.equal(optimized.patch.originalAudioPreserved,true);
   assert.equal(optimized.integrity.videoFrameCount,original.integrity.videoFrameCount);
   const metadata=await probe(optimized.output);
   assert.equal(metadata.streams[1].sample_rate,'44100');
   if (original.outputVideoCodec==='h264') {
    assert.equal(optimized.integrity.originalAudioPacketsMatch,true);
    assert.equal(optimized.integrity.encodedCorePacketHashesMatch,true);
    assert.equal(optimized.integrity.videoPacketHashesMatch,false);
   } else assert.deepEqual(await readFile(optimized.output),await readFile(original.output));
   await assert.rejects(optimizeVideo(input,input+'-bad.mp4',{codecMode:'bogus'}),/Invalid codec mode/);
   await assert.rejects(optimizeVideo(input,input+'-bad.mp4',{method:'hdr',codecMode:'optimized'}),/Invalid codec mode/);
  }
 } finally {await rm(dir,{recursive:true,force:true});}
});

test('large high-FPS Original retains AAC profile even after default probe budget',{skip:!available,timeout:120000},async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'codec-large-'));
 try{
  const input=path.join(dir,'4k.mp4'),output=path.join(dir,'out.mp4');
  await run('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=3840x2160:rate=60','-f','lavfi','-i','sine=sample_rate=48000',
    '-t','0.6','-c:v','libx264','-crf','12','-preset','veryfast','-threads','2','-c:a','aac','-ac','2',input]);
  const result=await optimizeVideo(input,output);
  assert.ok(result.inputBytes>5000000,'fixture must exceed FFprobe default budget');
  assert.equal(result.patch.formulaVersion,3.1);
  assert.equal(result.patch.originalAudioPreserved,true);
  assert.equal(result.integrity.videoPacketHashesMatch,true);
  assert.equal(result.integrity.videoFrameCount,36);
  assert.equal(result.integrity.localDecodePassed,true);
 }finally{await rm(dir,{recursive:true,force:true});}
});
