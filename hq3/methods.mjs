import { copyFile, readFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectKilatFrame } from '../video-engine/src/kilatframe.js';
import { probe, run } from './media.mjs';

const hqEntry = fileURLToPath(new URL('./hq.mjs', import.meta.url));
const root = fileURLToPath(new URL('../', import.meta.url));
const binaryMethods = [
  ['matrix_c', 'Matrix C — Advanced MOOV Restructuring', 'Fast-start MOOV with validated internal restructuring and FREE padding.'],
  ['shift_a', 'Shift A — ×2', 'Scale media clocks and timing tables while keeping exact timestamps.'],
  ['shift_b', 'Shift B — ×4', 'Scale media clocks and timing tables while keeping exact timestamps.'],
  ['shift_c', 'Shift C — ×8', 'Scale media clocks and timing tables while keeping exact timestamps.'],
  ['shift_d', 'Shift D — ×16', 'Scale media clocks and timing tables while keeping exact timestamps.'],
  ['interleave_a', 'Interleave A — 12 samples/chunk', 'Repack original encoded samples and rebuild chunk offsets.'],
  ['interleave_b', 'Interleave B — 4 samples/chunk', 'Repack original encoded samples and rebuild chunk offsets.'],
  ['interleave_c', 'Interleave C — 1 sample/chunk', 'Repack original encoded samples and rebuild chunk offsets.'],
  ['canonical_b', 'Canonical B — Split Timing Entries', 'Split STTS and CTTS runs into equivalent entries of up to eight samples.']
];

export const methods = [
  { id: 'original', engine: 'original', variant: null, name: 'Original Video (Benchmark)',
    operation: 'Preserve the original samples and timing in a compatible MP4 benchmark.' },
  { id: 'hq1-v5', engine: 'hq1', variant: 'V5', name: 'JERUNG HQ1 V5 — Relative MOOV Shadow',
    operation: 'Run HQ1 with the source timescale, timeline interleaving, relative MOOV shadow and validated four-sample AAC tail.' },
  ...binaryMethods.map(([id, name, operation]) => ({
    id, engine: 'binary', variant: null, name: `JERUNG ${name}`, operation
  })),
  { id: 'vague-nova', engine: 'vague_nova', variant: null, name: 'JERUNG Vague Nova — Experimental',
    operation: 'Preserve video packets; encode padded AAC once, share two audio track references, and rebuild MP4 sample tables.' }
];

const mp4Brand = /^(?:isom|iso[2-9]|mp4[12]|avc1|hvc1|hev1|dby1|dvh1|M4V )$/;

export async function validateMp4Container(file) {
  const meta = await probe(file);
  if (!mp4Brand.test(meta.format.tags?.major_brand ?? '')) {
    throw new Error('Output does not declare a compatible MP4 file type');
  }
  return inspectKilatFrame(file);
}

export async function processMedia(method, input, output, workspace, stage, baselines) {
  const selected = methods.find(entry => entry.id === method?.id);
  if (!selected) throw new Error('Unknown HQ3 processing method');
  if (selected.engine === 'vague_nova') {
    stage('Encoding shared AAC and rebuilding MP4 sample tables');
    const execution = await run('python3', ['-m', 'hq3.vague_nova', input, output], { cwd: root });
    const binary = JSON.parse(execution.stdout);
    if (binary.status !== 'PASS' || binary.playback?.status !== 'DECODED' || !binary.videoPreserved || !binary.sharedAudio) {
      throw Object.assign(new Error('Vague Nova validation failed'), { binary });
    }
    return { binary };
  }
  if (selected.id === 'original' || selected.engine === 'binary') {
    const target = path.join(workspace, selected.id + path.extname(output));
    const report = path.join(workspace, selected.id + '.json');
    await run('python3', ['-m', 'hq3.binary_worker', input, selected.id, target, report], {
      cwd: root, onLine: stage
    });
    stage('Reading the binary validation report');
    const binary = JSON.parse(await readFile(report, 'utf8'));
    if (!['PASS', 'NO_CHANGE'].includes(binary.status)) {
      if (selected.id === 'original' && binary.reason?.includes('Unsupported visual extension uuid')) {
        // A valid MP4 benchmark can retain an opaque vendor UUID unchanged.
        await validateMp4Container(input);
        await copyFile(input, output);
        return { patch: null };
      }
      throw Object.assign(new Error(binary.reason ?? 'Binary experiment failed'), { binary });
    }
    await rename(target, output);
    return { binary };
  }

  const base = path.join(workspace, 'hq1-base.mp4');
  stage('Running the HQ1 core');
  const execution = await run(process.execPath, [hqEntry, input, base], {
    env: { JERUNG_ENCODE_MODE: 'hq-hevc', JERUNG_PRESERVE_VIDEO_CLOCK: '1' }
  });
  const core = JSON.parse(execution.stdout);
  delete core.output;
  baselines.set('hq1', { base });
  if (core.validationErrors?.length) throw new Error(core.validationErrors.join('; '));
  await validateMp4Container(base);
  const sourceInfo = await probe(input);
  const baseInfo = await probe(base);
  if (sourceInfo.video?.time_base !== baseInfo.video?.time_base) throw new Error('HQ1 V5 changed the source video timescale');
  if (baseInfo.audio?.length !== 1 || baseInfo.audio[0].codec_name !== 'aac' ||
      baseInfo.audio[0].profile !== 'LC' || ![1, 2].includes(baseInfo.audio[0].channels)) {
    throw new Error('HQ1 V5 requires one mono/stereo AAC-LC track');
  }
  stage('Applying KilatFrame V5 relative MOOV shadow');
  const patched = await run('python3', ['-m', 'hq3.kilat_v5', base, output, String(baseInfo.audio[0].channels)], { cwd: root });
  const patch = JSON.parse(patched.stdout);
  const structure = await validateMp4Container(output);
  if (patch.variant !== 'V5' || !patch.relativeShadow || patch.audioSamplesReplaced !== 4 ||
      !structure.hiddenMoov?.relativeOffsets || structure.mdats.length !== 2 || structure.mdats[1].size !== 68) throw new Error('Invalid V5 patch result');
  return { core, patch };
}
