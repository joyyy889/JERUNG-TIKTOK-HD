import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { compare, inspect } from './media.mjs';
import { validatePlaybackFps } from './kilat-analysis.mjs';
import { methods, processMedia } from './methods.mjs';
import { classify, tiktokUrl } from './tiktok.mjs';

test('the catalog contains exactly the twelve active HQ3 methods', async () => {
  assert.deepEqual(methods.map(method => method.id), ['original', 'hq1-v5', 'matrix_c',
    'shift_a', 'shift_b', 'shift_c', 'shift_d', 'interleave_a', 'interleave_b', 'interleave_c', 'canonical_b', 'vague-nova']);
  for (const id of ['hq1', 'hq1-v1', 'hq1-v2', 'hq1-v3', 'hq2']) {
    await assert.rejects(processMedia({ id }), /Unknown HQ3 processing method/);
  }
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


test('Vague Nova preserves video and shares added AAC packet offsets', { skip: !process.env.HQ3_NOVA_TEST_VIDEO }, async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'hq3-nova-test-'));
  try {
    const method = methods.find(entry => entry.id === 'vague-nova');
    const result = await processMedia(method, path.resolve(process.env.HQ3_NOVA_TEST_VIDEO),
      path.join(workspace, 'nova.mp4'), workspace, () => {}, new Map());
    assert.equal(result.binary.status, 'PASS');
    assert.equal(result.binary.playback.status, 'DECODED');
    assert.equal(result.binary.videoPreserved, true);
    assert.equal(result.binary.sharedAudio, true);
    assert.equal(result.binary.audioTracks, 3);
    assert.equal(result.binary.formulaVersion, 2);
    assert.equal(result.binary.silenceTailSamples, 18);
    assert.ok(result.binary.hiddenAudioBytes > 0);
    assert.ok(result.binary.originalAudioSamples > 0);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test('HQ1 V5 retains the original clock and produces a verified relative shadow', { skip: !process.env.HQ3_V5_TEST_VIDEO }, async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'hq3-v5-test-'));
  try {
    const method = methods.find(entry => entry.id === 'hq1-v5');
    const result = await processMedia(method, path.resolve(process.env.HQ3_V5_TEST_VIDEO),
      path.join(workspace, 'v5.mp4'), workspace, () => {}, new Map());
    assert.equal(result.patch.variant, 'V5');
    assert.equal(result.patch.relativeShadow, true);
    assert.equal(result.patch.secondaryMdatSize, 68);
    assert.equal(result.patch.audioSamplesReplaced, 4);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
