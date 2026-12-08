import { copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { patchKilatFrame, variants } from '../video-engine/src/kilatframe.js';
import { probe, run } from './media.mjs';

const hqEntry = fileURLToPath(new URL('./hq.mjs', import.meta.url));
const titles = {
  V0: 'Original engine',
  V1: 'Hidden MOOV',
  V2: 'Dual MDAT',
  V3: 'Hidden MOOV and dual MDAT',
  V4: 'Full patch with AAC tail replacement'
};
const descriptions = {
  V1: 'Duplicate MOOV inside FREE. Original audio and video packets retained.',
  V2: 'Append a 68-byte secondary MDAT with four unreferenced 15-byte AAC-LC silence samples.',
  V3: 'Combine hidden MOOV and dual MDAT. Shift primary chunks by twice MOOV size plus 64 bytes.',
  V4: 'Apply both container patches and map the final four AAC samples to the secondary MDAT.'
};

export const methods = [
  { id: 'original', engine: 'original', variant: null, name: 'Original Video',
    operation: 'Byte-identical copy for the benchmark.' },
  ...variants.map(variant => ({
    id: variant === 'V0' ? 'hq1' : `hq1-${variant.toLowerCase()}`,
    engine: 'hq1', variant, name: `JERUNG HQ1 · ${variant} ${titles[variant]}`,
    operation: descriptions[variant] ?? 'HEVC strict stream copy or H.264 to HEVC encoding with adaptive bitrate.'
  })),
  { id: 'hq2', engine: 'hq2', variant: 'V0', name: 'JERUNG HQ2 · Original engine',
    operation: 'Original timestamp engine. Stream-copies A/V and intentionally changes playback timing.' }
];

async function runCore(engine, input, output) {
  if (!['hq1', 'hq2'].includes(engine)) throw new Error('Unknown JERUNG engine');
  const execution = await run(process.execPath, [hqEntry, input, output], {
    env: { JERUNG_ENCODE_MODE: engine === 'hq1' ? 'hq-hevc' : 'timestamp' }
  });
  const result = JSON.parse(execution.stdout);
  delete result.output;
  return result;
}

export async function processMedia(method, input, output, workspace, stage, baselines) {
  if (method.id === 'original') {
    stage('Copying the benchmark video');
    await copyFile(input, output);
    return { patch: null };
  }
  const patchRequested = method.variant !== 'V0';
  if (patchRequested && (method.engine !== 'hq1' || !variants.slice(1).includes(method.variant))) {
    throw new Error('KilatFrame variants are available only for HQ1');
  }

  let core = baselines.get(method.engine);
  if (!core) {
    const base = `${workspace}/${method.engine}-base.mp4`;
    stage(`Running the ${method.engine.toUpperCase()} core`);
    try {
      const result = await runCore(method.engine, input, base);
      core = { base, result };
    } catch (error) {
      core = { error };
    }
    baselines.set(method.engine, core);
  }
  if (core.error) throw core.error;
  if (patchRequested) {
    stage(`Applying KilatFrame ${method.variant}`);
    const patch = await patchKilatFrame(core.base, output, method.variant, { ...await probe(core.base), retainInvalid: true });
    return { core: core.result, patch };
  }
  stage('Copying the original engine output');
  await copyFile(core.base, output);
  return { core: core.result, patch: null };
}
