import { detectSignature, signHQ } from '../src/signature.js';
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

test('HDR and Upscale publish validated V4 outputs after one transform encode', { skip: !canTest }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'jerung-transform-v4-'));
  const hdrEncoder = process.env.JERUNG_HDR_ENCODER;
  const resizeEncoder = process.env.JERUNG_RESIZE_ENCODER;
  process.env.JERUNG_HDR_ENCODER = process.env.JERUNG_RESIZE_ENCODER = 'libx265';
  try {
    const input = path.join(dir, 'source.mov');
    const hdr = path.join(dir, 'hdr.mp4');
    const resized = path.join(dir, 'resized.mp4');
    await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=96x64:rate=30000/1001',
      '-f', 'lavfi', '-i', 'sine=sample_rate=44100', '-t', '0.8',
      '-vf', "select='not(eq(mod(n,7),3))'", '-fps_mode', 'passthrough',
      '-c:v', 'libx264', '-c:a', 'pcm_s16le', input]);
    const hdrResult = await optimizeVideo(input, hdr, { method: 'hdr' });
    const resizeResult = await optimizeVideo(hdr, resized, { method: 'resize', resolution: 'hd' });
    assert.equal(hdrResult.audioMode, 'aac-lc');
    assert.equal(resizeResult.audioMode, 'copy');
    assert.equal(hdrResult.properties.width, 96);
    assert.equal(hdrResult.properties.height, 64);
    assert.equal(resizeResult.properties.width, 1620);
    assert.equal(resizeResult.properties.height, 1080);
    for (const [result, file] of [[hdrResult, hdr], [resizeResult, resized]]) {
      assert.equal(await detectSignature(file, probe), 'Other');
      const { streams } = await probe(file);
      const [video, audio] = streams;
      assert.equal(video.color_transfer, 'smpte2084');
      assert.equal(video.color_primaries, 'bt2020');
      assert.equal(video.pix_fmt, 'yuv420p10le');
      assert.equal(video.has_b_frames, 0);
      assert.equal(audio.sample_rate, '48000');
      assert.equal(audio.channel_layout, 'stereo');
      assert.equal(result.settings.gopFrames, 15);
      assert.equal(result.integrity.videoPacketHashesMatch, true);
      assert.equal(result.integrity.videoFrameCount, Number(video.nb_frames));
      assert.equal(result.integrity.localDecodePassed, true);
      assert.equal(result.patch.audioSamplesReplaced, 4);
      assert.equal((await inspectKilatFrame(file)).hiddenMoov.kind, 'relative');
    }
    const silent = path.join(dir, 'silent.mp4');
    await run(ffmpeg, ['-v', 'error', '-i', input, '-map', '0:v:0', '-c', 'copy', silent]);
    const previous = await readFile(resized);
    await assert.rejects(optimizeVideo(silent, resized, { method: 'resize', resolution: 'hd' }),
      /V4 require exactly one audio track/);
    assert.deepEqual(await readFile(resized), previous);
  } finally {
    if (hdrEncoder === undefined) delete process.env.JERUNG_HDR_ENCODER;
    else process.env.JERUNG_HDR_ENCODER = hdrEncoder;
    if (resizeEncoder === undefined) delete process.env.JERUNG_RESIZE_ENCODER;
    else process.env.JERUNG_RESIZE_ENCODER = resizeEncoder;
    await rm(dir, { recursive: true, force: true });
  }
});

test('signature preserves V4 HDR packets and needs the relative shadow as well as tags', { skip: !canTest }, async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'hq-signature-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const source = path.join(dir, 'source.mp4');
  const signed = path.join(dir, 'signed.mp4');
  const control = path.join(dir, 'control.mp4');
  await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=96x64:rate=30',
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '1',
    '-c:v', 'libx265', '-x265-params', 'pools=1:frame-threads=1:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc', '-pix_fmt', 'yuv420p10le',
    '-color_primaries', 'bt2020', '-colorspace', 'bt2020nc', '-color_trc', 'smpte2084',
    '-c:a', 'aac', source]);
  await patchKilatFrame(source, signed, 'V4', { native: true, audio: (await probe(source)).streams.slice(1) });
  const packets = async () => (await run(ffprobe, ['-v', 'error', '-show_packets',
    '-show_data_hash', 'sha256', '-show_entries', 'packet=stream_index,pts,dts,duration,data_hash',
    '-of', 'json', signed])).stdout;
  const before = await packets();
  assert.equal(await detectSignature(signed, probe), 'Other');
  await signHQ(signed);
  assert.equal(await packets(), before);
  assert.equal((await probe(signed)).streams[0].color_transfer, 'smpte2084');
  assert.equal(await detectSignature(signed, probe), 'Jerung HD Optimized');
  const bytes = await readFile(signed);
  const shadow = (await inspectKilatFrame(signed)).hiddenMoov;
  // A valid MP4 with both tags but a different top-level layout.
  const altered = Buffer.from(bytes);
  altered.write('skip', shadow.offset - 4);
  await writeFile(control, altered);
  assert.equal((await probe(control)).format.tags.encoder, 'JERUNG HD');
  assert.equal(await detectSignature(control, probe), 'Other');
  bytes[shadow.offset + 12] ^= 1;
  await writeFile(signed, bytes);
  assert.equal(await detectSignature(signed, probe), 'Other');
});
