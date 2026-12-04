import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { timestampArgs, verifyTimestampPackets } from '../src/timestamp.js';
import { run, optimizeVideo } from '../src/optimizer.js';

test('timestamp experiment uses stream copy and 19200 timescale', () => {
  const args = timestampArgs('in.mov','out.mp4');
  assert.equal(args[args.indexOf('-itsscale')+1],'2');
  assert.equal(args[args.indexOf('-c')+1],'copy');
  assert.equal(args[args.indexOf('-video_track_timescale')+1],'19200');
});
test('packet validation rejects changed hashes or timings', () => {
  const a=[{pts_time:'0',dts_time:'-0.01',data_hash:'A'},
    {pts_time:'0.02',dts_time:'0.01',data_hash:'B'}];
  const b=[{pts_time:'0',dts_time:'-0.02',data_hash:'A'},
    {pts_time:'0.04',dts_time:'0.02',data_hash:'B'}];
  assert.equal(verifyTimestampPackets(a,b).videoPacketCount,2);
  assert.throws(()=>verifyTimestampPackets(a,[b[0],{...b[1],data_hash:'C'}]),/hash mismatch/);
  assert.throws(()=>verifyTimestampPackets(a,[b[0],{...b[1],pts_time:'0.02'}]),/scaling mismatch/);
});
test('integration: H.264 silent clip preserves packet hashes and scales timeline', async t => {
  if (process.env.JERUNG_ENCODE_MODE && process.env.JERUNG_ENCODE_MODE !== 'timestamp') {
    t.skip('Requires timestamp mode'); return;
  }
  const ffmpeg=process.env.FFMPEG_PATH||'ffmpeg';
  try {
    await run(ffmpeg,['-version']);
    await run(process.env.FFPROBE_PATH||'ffprobe',['-version']);
  } catch { t.skip('FFmpeg/FFprobe unavailable'); return; }
  const dir=await mkdtemp(path.join(tmpdir(),'jerung-timestamp-'));
  try {
    const input=path.join(dir,'input.mp4'),output=path.join(dir,'output.mp4');
    await run(ffmpeg,['-v','error','-y','-f','lavfi','-i','testsrc2=size=160x90:rate=60',
      '-t','2','-c:v','libx264','-bf','2','-pix_fmt','yuv420p',input]);
    const result=await optimizeVideo(input,output);
    assert.equal(result.mode,'lossless-video-timestamp-experimental');
    assert.equal(result.integrity.videoPacketCount,120);
    assert.equal(result.integrity.videoPacketHashesMatch,true);
    assert.equal(result.reencodedVideo,false);
    assert.ok(Math.abs(result.properties.fps-30)<0.6);
  } finally { await rm(dir,{recursive:true,force:true}); }
});
