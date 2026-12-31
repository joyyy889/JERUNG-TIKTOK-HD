import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { optimizeVideo, probe, run } from '../src/optimizer.js';

const available = ['ffmpeg', 'ffprobe', process.env.PYTHON_PATH || 'python3'].every(
  (command, i) => spawnSync(command, [i === 2 ? '--version' : '-version']).status === 0);

test('Jerung auto routes AVC and HEVC, respects explicit V0 and preserves 44.1 kHz compatibility', { skip: !available }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'hq1-nova-test-'));
  try {
    for (const [codec, rate, kilatframe, native] of [
      ['h264', 48000, undefined, false],
      ['hevc', 48000, undefined, true],
      ['hevc', 48000, 'V0', false],
      ['hevc', 44100, undefined, false],
    ]) {
      const encoder = codec === 'hevc' ? 'libx265' : 'libx264';
      const source = path.join(dir, [codec, rate, kilatframe].join('-') + '.mp4');
      const output = path.join(dir, source + '-out.mp4');
      await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=96x64:rate=30',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=' + rate, '-t', '2',
        '-c:v', encoder, '-threads', '2', '-bf', '0', '-c:a', 'aac', '-ac', '2',
        '-movflags', '+faststart', source]);
      const result = await optimizeVideo(source, output, { kilatframe });
      assert.equal(result.method, 'jerung');
      assert.equal(result.integrity.localDecodePassed, true);
      if (native && result.fallbackReason) assert.match(result.fallbackReason,/V6 rejected: .*ffmpeg.*LFE/s);
      if (native && !result.fallbackReason) {
        assert.equal(result.patch.variant,'V6');
        assert.equal(result.mode, 'hq-hevc-native-copy');
        assert.equal(result.patch.nativeHevcRemux, true);
        assert.equal(result.integrity.audioTimingMatch, true);
        assert.equal(result.outputVideoCodec, codec);
        continue;
      }
      assert.equal(result.mode, rate===48000?'vague-nova-v3.1':'vague-nova-v2');
      assert.equal(result.patch.formulaVersion, rate===48000?3.1:2);
      assert.equal(result.patch.silenceTailSamples, rate===48000?17:18);
      assert.equal(result.patch.sharedAudio, true);
      const info = await probe(output);
      assert.equal(info.streams.find(s => s.codec_type === 'video').codec_name, codec);
      assert.equal(info.streams.filter(s => s.codec_type === 'audio').length, 3);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
