import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildHdrEncoding } from '../src/hdr.js';
import { buildResizeEncoding, resizeDimensions } from '../src/resize.js';
import { optimizeVideo, probe, run } from '../src/optimizer.js';

const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const ffprobe = process.env.FFPROBE_PATH || 'ffprobe';

test('HDR and resolution keep their NVIDIA encoder defaults', () => {
  const sdr = {width: 192, height: 108, pix_fmt: 'yuv420p'};
  const hdr = {...sdr, pix_fmt: 'yuv420p10le', color_transfer: 'arib-std-b67'};
  const target = resizeDimensions(sdr, 'hd');

  for (const [encoding, pixelFormat] of [
    [buildHdrEncoding(sdr, 1_000_000), 'p010le'],
    [buildHdrEncoding(hdr, 1_000_000), 'p010le'],
    [buildResizeEncoding(sdr, target, 1_000_000), 'yuv420p'],
    [buildResizeEncoding(hdr, target, 1_000_000), 'p010le']
  ]) {
    assert.equal(encoding.encoder, 'hevc_nvenc');
    assert.equal(encoding.args[encoding.args.indexOf('-c:v') + 1], 'hevc_nvenc');
    assert.equal(encoding.args[encoding.args.indexOf('-pix_fmt') + 1], pixelFormat);
  }
});

test('engine dispatch keeps HQ2 Jerung, HDR conversion and resolution independent', async t => {
  try {
    await run(ffmpeg, ['-version']);
    await run(ffprobe, ['-version']);
  } catch {
    t.skip('FFmpeg/FFprobe unavailable');
    return;
  }

  const dir = await mkdtemp(path.join(tmpdir(), 'jerung-methods-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const input = path.join(dir, 'source.mp4');
  await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=30',
    '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', input]);

  const useNvenc = process.env.JERUNG_TEST_NVENC === '1';
  const encoder = useNvenc ? 'hevc_nvenc' : 'libx265';
  for (const key of ['JERUNG_HDR_ENCODER', 'JERUNG_RESIZE_ENCODER']) {
    const original = process.env[key];
    if (useNvenc) delete process.env[key];
    else process.env[key] = encoder;
    t.after(() => {
      if (original === undefined) delete process.env[key];
      else process.env[key] = original;
    });
  }

  async function processClip(source, name, options) {
    const output = path.join(dir, name + '.mp4');
    const result = await optimizeVideo(source, output, options);
    const info = await probe(output);
    return {result, video: info.streams.find(s => s.codec_type === 'video'), output};
  }

  await t.test('Jerung keeps HQ2 timestamp scaling and identical video packets', async t => {
    if (process.env.JERUNG_ENCODE_MODE && process.env.JERUNG_ENCODE_MODE.toLowerCase() !== 'timestamp') {
      t.skip('Requires the HQ2 timestamp mode');
      return;
    }
    const {result, video} = await processClip(input, 'jerung');
    assert.equal(result.mode, 'lossless-video-timestamp-experimental');
    assert.equal(result.timestampScale, 2);
    assert.equal(result.integrity.videoPacketHashesMatch, true);
    assert.equal(video.codec_name, 'h264');
    assert.deepEqual([video.width, video.height], [160, 90]);
  });

  await t.test('HDR and Smart HDR output HEVC Main 10 with BT.2020 PQ', async () => {
    const converted = await processClip(input, 'hdr', {method: 'hdr'});
    const enhanced = await processClip(converted.output, 'smart-hdr', {method: 'hdr'});
    assert.equal(converted.result.mode, 'sdr-to-hdr');
    assert.equal(enhanced.result.mode, 'smart-hdr');
    for (const {result, video} of [converted, enhanced]) {
      assert.equal(result.encoder, encoder);
      assert.equal(video.codec_name, 'hevc');
      assert.equal(video.profile, 'Main 10');
      assert.equal(video.color_primaries, 'bt2020');
      assert.equal(video.color_transfer, 'smpte2084');
      assert.deepEqual([video.width, video.height], [160, 90]);
    }
  });

  await t.test('Change Resolution renders the HD preset without timestamp scaling', async () => {
    const {result, video} = await processClip(input, 'hd', {method: 'resize', resolution: 'hd'});
    assert.equal(result.mode, 'resize');
    assert.equal(result.encoder, encoder);
    assert.equal(video.codec_name, 'hevc');
    assert.equal(video.pix_fmt, 'yuv420p');
    assert.deepEqual([video.width, video.height], [1920, 1080]);
    assert.equal(video.avg_frame_rate, '30/1');
  });
});
