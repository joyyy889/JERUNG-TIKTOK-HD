import { constants } from 'node:fs';
import { copyFile, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { variants } from '../video-engine/src/kilatframe.js';
import { containerEvidence, patchIssues } from './kilat-analysis.mjs';
import { compare, inspect, run } from './media.mjs';
import { runCore, runVariant } from './methods.mjs';

async function main(input, zip) {
  if (!input || !/\.(mp4|mov)$/i.test(input) || (zip && !/\.zip$/i.test(zip))) {
    throw new Error('Usage: npm run test:kilatframe -- <input.mp4|input.mov> [output.zip]');
  }
  const source = path.resolve(input);
  const archive = path.resolve(zip ?? `kilatframe-${new Date().toISOString().replace(/[:.]/g, '-')}.zip`);
  const work = await mkdtemp(path.join(tmpdir(), 'jerung-kilatframe-'));
  const target = name => path.join(work, name);
  const logs = (name, data) => writeFile(target(name + '.json'), JSON.stringify(data, null, 2) + '\n');
  try {
    const original = await inspect(source);
    await logs('source-analysis', { input: path.basename(source), media: original, ...await containerEvidence(source) });
    const summary = [];
    for (const engine of ['hq1', 'hq2']) {
      const baseline = target(`${engine}-V0.mp4`);
      let core;
      let before;
      let coreError;
      try {
        core = await runCore(engine, source, baseline);
        before = await inspect(baseline);
      } catch (error) {
        coreError = error;
      }
      for (const variant of variants) {
        const name = `${engine}-${variant}`;
        const output = target(name + '.mp4');
        const result = { engine, variant, core };
        try {
          if (coreError) throw coreError;
          result.patch = variant === 'V0' ? null : await runVariant(variant, baseline, output, before);
          result.media = variant === 'V0' ? before : await inspect(output);
          Object.assign(result, await containerEvidence(output));
          result.vsSource = compare(original, result.media);
          result.vsV0 = variant === 'V0' ? null : patchIssues(before, result.media, variant);
          result.flags = [...new Set([
            ...result.vsSource.issues, ...(result.vsV0?.issues ?? []),
            ...(result.structureError ? [result.structureError] : [])
          ])];
          result.status = result.flags.length ? 'flagged' : 'passed';
          result.video = name + '.mp4';
        } catch (error) {
          result.status = 'failed';
          result.error = error.message;
          await rm(output, { force: true });
        }
        await logs(name, result);
        summary.push({ engine, variant, status: result.status, video: result.video,
          flags: result.flags, error: result.error, analysis: name + '.json' });
        console.log(`${engine.toUpperCase()} ${variant}: ${result.status}${result.error ? ' · ' + result.error : ''}`);
      }
    }
    await logs('summary', { source: path.basename(source), versions: {
      node: process.version,
      ffmpeg: (await run('ffmpeg', ['-version'])).stdout.split('\n')[0]
    }, results: summary });
    const files = (await readdir(work)).map(target);
    await run('zip', ['-q', '-0', '-j', target('result.zip'), ...files]);
    await copyFile(target('result.zip'), archive, constants.COPYFILE_EXCL);
    console.log(`Archive: ${archive}`);
    if (summary.some(entry => entry.status === 'failed')) process.exitCode = 1;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

try {
  const [, , input, zip, ...extra] = process.argv;
  if (extra.length) throw new Error('Expected one input and an optional ZIP path');
  await main(input, zip);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
