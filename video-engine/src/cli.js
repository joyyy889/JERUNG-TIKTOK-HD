#!/usr/bin/env node
import { optimizeVideo } from './optimizer.js';

const [, , input, output, flag, method, ...extra] = process.argv;
if (!input || !output || (flag !== undefined && (flag !== '--method' || !method || extra.length))) {
  console.error('Usage: npm run optimize -- <input.mp4|input.mov> <output.mp4> [--method hdr|jerung]');
  process.exit(2);
}

try {
  const result = await optimizeVideo(input, output, { method });
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(JSON.stringify({ success: false, error: error.message }, null, 2));
  process.exit(1);
}

