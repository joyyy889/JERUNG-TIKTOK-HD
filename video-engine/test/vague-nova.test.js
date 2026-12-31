import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { optimizeVideo, probe, run } from '../src/optimizer.js';

const available = ['ffmpeg', 'ffprobe', process.env.PYTHON_PATH || 'python3'].every(
  (command, i) => spawnSync(command, [i === 2 ? '--version' : '-version']).status === 0);

test('Nova V3.1 is the sole AVC/HEVC formula at 44.1 and 48 kHz', { skip: !available }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'hq1-nova-test-'));
  try {
    for (const [codec, rate, kilatframe] of [
      ['h264', 48000, undefined],
      ['h264', 44100, undefined],
      ['hevc', 48000, 'V0'],
      ['hevc', 44100, undefined],
    ]) {
      const encoder = codec === 'hevc' ? 'libx265' : 'libx264';
      const source = path.join(dir, [codec, rate, kilatframe].join('-') + '.mp4');
      const output = source + '-out.mp4';
      await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=96x64:rate=30',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=' + rate, '-t', '2',
        '-c:v', encoder, ...(codec === 'hevc' ? ['-x265-params', 'pools=1:frame-threads=1'] : []), '-threads', '2', '-bf', '2', '-c:a', 'aac', '-ac', '2',
        '-movflags', '+faststart', source]);
      const result = await optimizeVideo(source, output, { kilatframe });
      assert.equal(result.method, 'jerung');
      assert.equal(result.integrity.localDecodePassed, true);
      assert.equal(result.mode, 'vague-nova-v3.1');
      assert.equal(result.patch.formulaVersion, 3.1);
      assert.equal(result.patch.silenceTailSamples, 17);
      assert.equal(result.patch.originalAudioPreserved, true);
      assert.equal(result.patch.sharedAudioNormalized, rate === 44100);
      assert.equal(result.patch.sharedAudio, true);
      assert.equal(result.integrity.videoPacketHashesMatch, true);
      assert.equal(result.integrity.videoTimelineMatch, true);
      assert.equal(result.integrity.videoConfigMatch, true);
      for (const variant of ['V1', 'V2', 'V3', 'V4', 'V6']) {
        await assert.rejects(optimizeVideo(source, output, { kilatframe: variant }), /routing disabled/);
      }
      const info = await probe(output);
      assert.equal(info.streams.find(s => s.codec_type === 'video').codec_name, codec);
      assert.deepEqual(info.streams.filter(s => s.codec_type === 'audio').map(s => Number(s.sample_rate)), [rate, 48000, 48000]);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Python worker rejects extra formula arguments', { skip: !available }, async () => {
  const worker = new URL('../src/vague_nova.py', import.meta.url);
  const result = spawnSync(process.env.PYTHON_PATH || 'python3',
    [decodeURIComponent(worker.pathname), 'input.mp4', 'output.mp4', 'V2'], { encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /V3.1 only/);
});
