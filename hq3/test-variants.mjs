import { constants } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { analyzeOutput, containerEvidence } from './kilat-analysis.mjs';
import { inspect, run } from './media.mjs';
import { methods, outputExtension, processMedia } from './methods.mjs';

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
    const workspace = target('baselines');
    await mkdir(workspace);
    const baselines = new Map();
    for (const method of methods) {
      const { id, engine, variant, name } = method;
      const stem = variant ? `${engine}-${variant}` : id;
      const filename = stem + outputExtension(id, path.extname(source).toLowerCase());
      const output = target(filename);
      const result = { method: id, engine, variant };
      try {
        const details = await processMedia(method, source, output, workspace, () => {}, baselines);
        const { comparison, ...analysis } = await analyzeOutput(method, original, output, details, baselines);
        Object.assign(result, details, analysis, { vsSource: comparison });
        result.flags = comparison.issues;
        result.status = 'generated';
        result.video = filename;
      } catch (error) {
        result.status = 'failed';
        result.error = error.message;
        if (error.binary) result.binary = error.binary;
        await rm(output, { force: true });
      }
      await logs(stem, result);
      summary.push({ method: id, engine, variant, status: result.status, video: result.video,
        validation: result.validation, fps: result.fps, flags: result.flags, error: result.error, analysis: stem + '.json' });
      console.log(`${name}: ${result.status}${result.validation ? ' · validation ' + result.validation.status : ''}${result.error ? ' · ' + result.error : ''}`);
    }
    await logs('summary', { source: path.basename(source), versions: {
      node: process.version,
      ffmpeg: (await run('ffmpeg', ['-version'])).stdout.split('\n')[0]
    }, results: summary });
    const files = (await readdir(work, { withFileTypes: true })).filter(file => file.isFile()).map(file => target(file.name));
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
