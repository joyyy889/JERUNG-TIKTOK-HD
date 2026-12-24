import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { optimizeVideo, probe, run } from '../src/optimizer.js';

import { detectSignature } from '../src/signature.js';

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
      assert.equal(await detectSignature(output, probe), 'Jerung HD Optimized');
      const { format } = await probe(output);
      assert.equal(format.tags.encoder, 'JERUNG HD');
      assert.equal(format.tags.comment, 'JHD-HQ-V1');
      if (codec === 'h264') {
        const changed = path.join(dir, 'changed.mp4');
        const bytes = await readFile(output);
        bytes.write('JHD-HQ-V2', bytes.indexOf('JHD-HQ-V1'));
        await writeFile(changed, bytes);
        assert.equal(await detectSignature(changed, probe), 'Other');
        await writeFile(changed, bytes.subarray(0, 64));
        assert.equal(await detectSignature(changed, probe), 'Unknown');
      }
      assert.equal(result.integrity.localDecodePassed, true);
      if (native) {
        assert.equal(result.mode, 'hq-hevc-native-copy');
        assert.equal(result.patch.nativeHevcRemux, true);
        assert.equal(result.integrity.audioTimingMatch, true);
        assert.equal(result.outputVideoCodec, codec);
        continue;
      }
      assert.equal(result.mode, 'vague-nova-v2');
      assert.equal(result.patch.formulaVersion, 2);
      assert.equal(result.patch.silenceTailSamples, 18);
      assert.equal(result.patch.sharedAudio, true);
      const info = await probe(output);
      assert.equal(info.streams.find(s => s.codec_type === 'video').codec_name, codec);
      assert.equal(info.streams.filter(s => s.codec_type === 'audio').length, 3);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
