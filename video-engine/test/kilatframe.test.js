import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { inspectKilatFrame, patchKilatFrame } from '../src/kilatframe.js';
import { probe, run, optimizeVideo } from '../src/optimizer.js';

const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const ffprobe = process.env.FFPROBE_PATH || 'ffprobe';
const canTest = [ffmpeg, ffprobe].every(command => spawnSync(command, ['-version']).status === 0);

test('KilatFrame preserves validated offsets and emits a decodable four-sample AAC replacement', { skip: !canTest }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'jerung-kilatframe-test-'));
  const baseline = path.join(directory, 'source.mp4');
  try {
    await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=96x64:rate=30',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '1',
      '-c:v', 'libx265', '-x265-params','pools=1:frame-threads=1', '-c:a', 'aac', '-ac','2', '-movie_timescale','1000', '-movflags', '+faststart', baseline]);
    const structure = await inspectKilatFrame(baseline);
    const info = await probe(baseline);
    const audio = info.streams.filter(stream => stream.codec_type === 'audio');
    for (const variant of ['V1', 'V2', 'V3', 'V4']) {
      const output = path.join(directory, variant + '.mp4');
      const measured = await patchKilatFrame(baseline, output, variant, { audio });
      const checked = await inspectKilatFrame(output);
      const delta = checked.tracks[0].firstChunkOffset - structure.tracks[0].firstChunkOffset;
      if (variant !== 'V4') assert.equal(delta, measured.primaryChunkOffsetDelta);
      if (variant === 'V3') assert.equal(delta, 2 * checked.moovSize + 64);
      if (variant === 'V4') {
        assert.equal(checked.hiddenMoov.kind,'relative');
        assert.equal(checked.top.map(b=>b.type).join(','),'ftyp,moov,free,free,mdat,mdat');
        assert.equal(checked.tracks[0].samples,structure.tracks[0].samples);
        assert.equal(checked.tracks[1].samples,structure.tracks[1].samples);
      }
      if (variant !== 'V2') assert.equal(checked.hiddenMoov.freeSize, checked.moovSize + 20);
      if (variant !== 'V1') assert.equal(checked.mdats[1].size, 68);
      if (variant === 'V4') assert.equal(checked.tracks[1].lastChunkOffset, checked.mdats[1].offset + 8);
      await run(ffmpeg, ['-v', 'error', '-xerror', '-i', output, '-map', '0:v', '-map', '0:a', '-f', 'null', '-']);
    }
    const damaged = await readFile(baseline);
    const stco = damaged.indexOf('stco', damaged.indexOf('moov'));
    assert.ok(stco > 0);
    damaged.writeUInt32BE(0, stco + 12);
    const broken = path.join(directory, 'broken.mp4');
    await writeFile(broken, damaged);
    await assert.rejects(patchKilatFrame(broken, path.join(directory, 'invalid.mp4'), 'V1'), /chunk points outside/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test('HQ1 V4 preserves H.264 frame count and native HEVC configuration through the final patch', {skip:!canTest}, async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'jerung-v4-stability-'));
  try{
    for(const codec of ['libx264','libx265']){
      const input=path.join(dir,codec+'.mp4'), output=path.join(dir,codec+'-out.mp4');
      await run(ffmpeg,['-v','error','-f','lavfi','-i','testsrc2=size=96x64:rate=30',
        '-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','1.2',
        '-c:v',codec,...(codec==='libx265'?['-x265-params','pools=1:frame-threads=1']:[]),
        '-c:a','aac','-ac','2','-movflags','+faststart',input]);
      const a=await probe(input);
      const result=await optimizeVideo(input,output,{kilatframe:'V4'});
      const b=await probe(output);
      assert.equal(a.streams.find(s=>s.codec_type==='video').nb_frames,b.streams.find(s=>s.codec_type==='video').nb_frames);
      assert.equal(result.integrity.localDecodePassed,true);
      assert.equal(result.integrity.audioTimingMatch,true);
      assert.equal(result.patch.secondaryMdatSize,68);
      assert.equal(result.patch.nativeHevcRemux,codec==='libx265');
      assert.equal((await inspectKilatFrame(output)).hiddenMoov.kind,'relative');
    }
  }finally{await rm(dir,{recursive:true,force:true});}
});
