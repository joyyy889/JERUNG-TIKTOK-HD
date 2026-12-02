#!/usr/bin/env node
import { optimizeVideo } from './optimizer.js';

const [, , input, output, flag, method, resolutionFlag, resolution, ...extra] = process.argv;
const validMethod = flag === undefined || (flag === '--method' && method);
const validResolution = method === 'resize'
  ? resolutionFlag === '--resolution' && resolution
  : resolutionFlag === undefined;
if (!input || !output || !validMethod || !validResolution || extra.length) {
  console.error('Usage: npm run optimize -- <input.mp4|input.mov> <output.mp4> [--method hdr|jerung|resize [--resolution hd|2k|4k]]');
  process.exit(2);
}

try {
  const result = await optimizeVideo(input, output, { method, resolution });
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(JSON.stringify({ success: false, error: error.message }, null, 2));
  process.exit(1);
}

