import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { optimizeVideo, probe, run } from '../src/optimizer.js';

const available = ['ffmpeg', 'ffprobe', process.env.PYTHON_PATH || 'python3'].every(
  (command, i) => spawnSync(command, [i === 2 ? '--version' : '-version']).status === 0);

test('default Jerung Method uses Vague Nova V2 and preserves H.264/HEVC', { skip: !available }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'hq1-nova-test-'));
  try {
    for (const [encoder, codec] of [['libx264', 'h264'], ['libx265', 'hevc']]) {
      const source = path.join(dir, codec + '.mp4');
      const output = path.join(dir, codec + '-nova.mp4');
      await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=96x64:rate=30',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '2',
        '-c:v', encoder, '-threads', '2', '-bf', '0', '-c:a', 'aac', '-ac', '2',
        '-movflags', '+faststart', source]);
      const result = await optimizeVideo(source, output, { method: 'jerung' });
      assert.equal(result.mode, 'vague-nova-v2');
      assert.equal(result.patch.formulaVersion, 2);
      assert.equal(result.patch.silenceTailSamples, 18);
      assert.equal(result.patch.sharedAudio, true);
      assert.equal(result.integrity.localDecodePassed, true);
      const info = await probe(output);
      assert.equal(info.streams.find(s => s.codec_type === 'video').codec_name, codec);
      assert.equal(info.streams.filter(s => s.codec_type === 'audio').length, 3);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
