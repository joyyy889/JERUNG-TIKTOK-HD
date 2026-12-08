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

export const methods = ['hq1', 'hq2'].flatMap(engine => variants.map(variant => ({
  id: variant === 'V0' ? engine : `${engine}-${variant.toLowerCase()}`,
  engine,
  variant,
  name: `JERUNG ${engine.toUpperCase()} · ${variant} ${titles[variant]}`,
  operation: descriptions[variant] ?? (engine === 'hq1'
    ? 'HEVC strict stream copy or H.264 to HEVC encoding with adaptive bitrate.'
    : 'Original timestamp engine. Stream-copies A/V and intentionally changes playback timing.'),
  available: true,
  fields: {}
})));

export async function runCore(engine, input, output) {
  if (!['hq1', 'hq2'].includes(engine)) throw new Error('Unknown JERUNG engine');
  const execution = await run(process.execPath, [hqEntry, input, output], {
    env: { JERUNG_ENCODE_MODE: engine === 'hq1' ? 'hq-hevc' : 'timestamp' }
  });
  const result = JSON.parse(execution.stdout);
  delete result.output;
  return result;
}

export async function runVariant(variant, base, output, meta) {
  if (variant === 'V0') {
    await copyFile(base, output);
    return null;
  }
  return patchKilatFrame(base, output, variant, meta);
}

export async function processMedia(method, input, output, workspace, stage, baselines) {
  let core = baselines.get(method.engine);
  if (!core) {
    const base = `${workspace}/${method.engine}-base.mp4`;
    stage(`Running the ${method.engine.toUpperCase()} core`);
    try {
      const result = await runCore(method.engine, input, base);
      core = { base, result, meta: await probe(base) };
    } catch (error) {
      core = { error };
    }
    baselines.set(method.engine, core);
  }
  if (core.error) throw core.error;
  stage(method.variant === 'V0' ? 'Copying the original engine output' : `Applying KilatFrame ${method.variant}`);
  return { core: core.result, patch: await runVariant(method.variant, core.base, output, core.meta), base: core.base };
}
