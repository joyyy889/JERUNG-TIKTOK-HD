import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { compare, inspect } from './media.mjs';
import { validatePlaybackFps } from './kilat-analysis.mjs';
import { methods, processMedia } from './methods.mjs';
import { classify, tiktokUrl } from './tiktok.mjs';

test('the catalog includes the benchmark, HQ1 V0–V4 and HQ2 V0 alone', async () => {
  assert.deepEqual(methods.map(method => method.id), ['original', 'hq1', 'hq1-v1', 'hq1-v2', 'hq1-v3', 'hq1-v4', 'hq2']);
  await assert.rejects(
    processMedia({ engine: 'hq2', variant: 'V4' }),
    /KilatFrame variants are available only for HQ1/
  );
});

test('FPS validation uses decoded presentation cadence and the engine scale', () => {
  const clip = (cadenceFps, frameCount = 234) => ({ decode: { ok: true, cadenceFps, frameCount } });
  const source = clip(30);
  assert.equal(validatePlaybackFps(source, clip(30), 1).status, 'match');
  assert.equal(validatePlaybackFps(source, clip(15), 2).status, 'match');
  assert.equal(validatePlaybackFps(source, clip(12), 2).status, 'mismatch');
  assert.equal(validatePlaybackFps(source, clip(15), 1).status, 'mismatch');
  assert.equal(validatePlaybackFps(source, clip(15, 233), 2).status, 'mismatch');
  assert.equal(validatePlaybackFps(clip(null, 1), clip(null, 1), 1).status, 'unavailable');
});

test('only recognized TikTok links can be submitted to TikWM', () => {
  assert.equal(tiktokUrl('https://www.tiktok.com/@sample/video/123?lang=en'),
    'https://www.tiktok.com/@sample/video/123');
  assert.throws(() => tiktokUrl('https://www.tiktok.com.example.net/@sample/video/123'));
  assert.throws(() => tiktokUrl('https://example.net@www.tiktok.com/@sample/video/123'));
  assert.throws(() => tiktokUrl('https://www.tiktok.com/@sample'));
});

test('metadata-only evidence cannot establish passthrough', () => {
  assert.equal(classify(null, null), 'Inconclusive');
  assert.equal(classify(null, null, 'Quality Retained'), 'Quality Retained');
  assert.equal(classify(null, null, 'Playback Issue'), 'Playback Issue');
});

test('real MP4 repeated inspection agrees on file, packet, frame and timeline hashes', { skip: !process.env.HQ3_TEST_VIDEO }, async () => {
  const input = path.resolve(process.env.HQ3_TEST_VIDEO);
  const before = await inspect(input);
  const after = await inspect(input);
  const evidence = compare(before, after);
  for (const key of ['sameFile', 'sameVideo', 'sameVideoConfiguration', 'samePixels', 'sameVideoTimeline']) {
    assert.equal(evidence[key], true, key);
  }
  assert.equal(classify(before, after), 'Confirmed Passthrough');
  const modified = structuredClone(after);
  modified.packets.tracks[after.video.index].timelineSha256 = 'changed';
  assert.equal(classify(before, modified), 'Inconclusive');
});

test('HQ1 downgrades a 0.1 FPS difference only when duration, frames and timestamps pass', () => {
  const video = (fps, { duration = 7.8, frameCount = 234, backwardsDts = 0 } = {}) => ({
    video: { index: 0, avg_frame_rate: String(fps) },
    decode: { ok: true, cadenceFps: fps, frameCount, duration },
    packets: { tracks: { 0: { count: frameCount, missingTimestamps: 0, backwardsDts, maxDtsGap: 0.04 } } }
  });
  const source = video(30);
  for (const candidate of [
    video(29.899), video(29.95, { frameCount: 233 }),
    video(29.95, { duration: 8.1 }), video(29.95, { backwardsDts: 1 })
  ]) assert.equal(validatePlaybackFps(source, candidate, 1, true).status, 'mismatch');
  const warning = validatePlaybackFps(source, video(29.9), 1, true);
  assert.equal(warning.status, 'warning');
  assert.equal(warning.issues.length, 0);
});
