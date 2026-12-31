#!/usr/bin/env node
import { optimizeVideo } from './optimizer.js';

const usage = 'Usage: npm run optimize -- <input.mp4|input.mov> <output.mp4> [--method hdr|jerung|resize] [--resolution hd|2k|4k] [--codec-mode original|optimized] [--kilatframe V0 (legacy Nova alias)]';
const [, , input, output, ...args] = process.argv;
const flags = new Map();
for (let i = 0; i < args.length; i += 2) {
  const [flag, value] = args.slice(i, i + 2);
  if (!['--method', '--resolution', '--codec-mode', '--kilatframe'].includes(flag) || !value || flags.has(flag)) {
    console.error(usage);
    process.exit(2);
  }
  flags.set(flag, value);
}
const method = flags.get('--method');
const resolution = flags.get('--resolution');
const kilatframe = flags.get('--kilatframe');
if (!input || !output || (method === 'resize') !== Boolean(resolution)) {
  console.error(usage);
  process.exit(2);
}

try {
  const result = await optimizeVideo(input, output, { method, resolution, codecMode: flags.get('--codec-mode'), kilatframe });
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(JSON.stringify({ success: false, error: error.message }, null, 2));
  process.exit(1);
}

