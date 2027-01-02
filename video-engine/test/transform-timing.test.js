import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { optimizeVideo,probe,run } from '../src/optimizer.js';
import { validateResizeOutput } from '../src/resize.js';
const available=['ffmpeg','ffprobe','python3'].every((x,i)=>spawnSync(x,[i===2?'--version':'-version']).status===0);
async function packets(file,type){
 const {stdout}=await run('ffprobe',['-v','error','-select_streams',type,'-show_packets','-show_data_hash','sha256','-show_entries','packet=pts_time,dts_time,duration_time,data_hash','-of','json',file]);
 return JSON.parse(stdout).packets.map(({side_data_list,...p})=>p);
}
test('fractional video start and full range survive native V1.4 HDR/resize; Jerung stays Nova V3.1', {skip:!available},async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'nova-transform-clock-')), input=path.join(dir,'input.mp4');
 const hdr=process.env.JERUNG_HDR_ENCODER,resize=process.env.JERUNG_RESIZE_ENCODER;
 process.env.JERUNG_HDR_ENCODER=process.env.JERUNG_RESIZE_ENCODER='libx265';
 try{
  const raw=path.join(dir,'raw.mp4');
  await run('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=96x64:rate=30','-f','lavfi','-i','sine=sample_rate=48000','-t','0.8','-c:v','libx264','-bf','0','-threads','2','-pix_fmt','yuv420p','-color_range','pc','-colorspace','bt470bg','-color_primaries','bt470bg','-color_trc','smpte170m','-c:a','aac','-ac','2','-video_track_timescale','90000','-movie_timescale','10000','-movflags','+faststart',raw]);
  await run('ffmpeg',['-v','error','-copyts','-itsoffset','0.0988','-i',raw,'-i',raw,'-map','0:v:0','-map','1:a:0','-c','copy','-video_track_timescale','90000','-movie_timescale','10000','-movflags','+faststart',input]);
  const before=await probe(input),v=before.streams[0];
  assert.equal(Number(v.start_time),0.0988);
  assert.equal(v.color_range,'pc');
  const original=await packets(input,'a:0'),video=await packets(input,'v:0');
  for(const method of ['jerung','hdr','resize']){
   const out=path.join(dir,method+'.mp4'),result=await optimizeVideo(input,out,{method,...(method==='resize'?{resolution:'hd'}:{})});
   assert.equal(result.integrity.localDecodePassed,true);
   if(method==='jerung'){
    assert.equal(result.patch.formulaVersion,3.1);assert.equal(result.patch.silenceTailSamples,17);
    assert.equal(result.patch.originalAudioPreserved,true);
    assert.deepEqual(await packets(out,'a:0'),original);
   }else{
    assert.equal(result.patch.engine,'NEW JERUNG');assert.equal(result.patch.version,'1.4.0');
    assert.equal(result.patch.aux.tail_samples,18);assert.equal(result.patch.unreferenced.extra_silence_bytes,6);
    assert.equal(result.patch.validation.indexed_primary_hashes_match_base,true);
    assert.equal(result.patch.validation.source_decoded_picture_hashes_match,true);
    assert.equal(result.patch.validation.shared_aux_ranges,true);
    assert.deepEqual((await probe(out)).streams.filter(s=>s.codec_type==='audio').map(s=>Number(s.sample_rate)),[44100,48000,48000]);
   }
   assert.deepEqual((await packets(out,'v:0')).map(p=>p.pts_time),video.map(p=>p.pts_time));
   const after=(await probe(out)).streams[0];
   assert.equal(Number(after.start_time),0.0988);
   if(method==='hdr')assert.equal(after.color_transfer,'smpte2084');
   if(method==='resize')assert.equal(after.color_range,'pc');
  }
 }finally{
  if(hdr===undefined)delete process.env.JERUNG_HDR_ENCODER;else process.env.JERUNG_HDR_ENCODER=hdr;
  if(resize===undefined)delete process.env.JERUNG_RESIZE_ENCODER;else process.env.JERUNG_RESIZE_ENCODER=resize;
  await rm(dir,{recursive:true,force:true});
 }
});
test('full-range alias permitted only when both streams are full range',()=>{
 const src={color_range:'pc'},v={codec_name:'hevc',codec_tag_string:'hvc1',pix_fmt:'yuvj420p',color_range:'pc'};
 assert.doesNotThrow(()=>validateResizeOutput(src,v,'yuv420p'));
 assert.throws(()=>validateResizeOutput({...src,color_range:'tv'},v,'yuv420p'));
 assert.throws(()=>validateResizeOutput(src,{...v,color_range:'tv'},'yuv420p'));
 assert.throws(()=>validateResizeOutput(src,v,'yuv420p10le'));
});
