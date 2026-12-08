import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { compare, inspect, probe } from './media.mjs';
import { methods, processMedia, settings } from './methods.mjs';
import { classify, tiktokUrl } from './tiktok.mjs';

test('method options preserve defaults and reject unexpected values', () => {
  const shadow = methods.find(method => method.id === 'shadow');
  assert.equal(settings(shadow).fps, '990899/16517');
  assert.throws(() => settings(shadow, { audioBitrate: '128k -i /etc/passwd' }), /Invalid audioBitrate/);
  const luis = methods.find(method => method.id === 'luis');
  assert.equal(settings(luis).scale, null);
  assert.throws(() => settings(luis, { scale: 0 }), /Invalid scale/);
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

test('real MP4 control preserves file, video packets, pixels and timeline', { skip: !process.env.HQ3_TEST_VIDEO }, async () => {
  const input = path.resolve(process.env.HQ3_TEST_VIDEO);
  const directory = await mkdtemp(path.join(tmpdir(), 'hq3-test-'));
  try {
    const output = path.join(directory, 'control.mp4');
    const before = await inspect(input);
    await processMedia('original', input, output, before, {}, () => {}, directory);
    const after = await inspect(output);
    const evidence = compare(before, after);
    for (const key of ['sameFile', 'sameVideo', 'sameVideoConfiguration', 'samePixels', 'sameVideoTimeline']) {
      assert.equal(evidence[key], true, key);
    }
    assert.equal(classify(before, after), 'Confirmed Passthrough');
    const modified = structuredClone(after);
    modified.packets.tracks[after.video.index].timelineSha256 = 'changed';
    assert.equal(classify(before, modified), 'Inconclusive');
    assert.equal((await probe(input)).video.width, after.video.width);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
