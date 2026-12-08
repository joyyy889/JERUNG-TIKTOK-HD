import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { compare, inspect } from './media.mjs';
import { methods } from './methods.mjs';
import { classify, tiktokUrl } from './tiktok.mjs';

test('only the two JERUNG cores and their explicit variants are selectable', () => {
  assert.equal(methods.length, 10);
  for (const engine of ['hq1', 'hq2']) {
    const family = methods.filter(method => method.engine === engine);
    assert.deepEqual(family.map(method => method.variant), ['V0', 'V1', 'V2', 'V3', 'V4']);
    assert.equal(family[0].id, engine);
  }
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
