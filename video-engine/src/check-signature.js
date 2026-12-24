import path from 'node:path';
import { probe } from './optimizer.js';
import { inspectSignature } from './signature.js';

const [file, option, ...extra] = process.argv.slice(2);
if (!file || (option && option !== '--details') || extra.length) {
  console.error('Usage: node src/check-signature.js <file.mp4> [--details]');
  process.exitCode = 2;
} else {
  const result = await inspectSignature(path.resolve(file), probe);
  console.log(option ? JSON.stringify(result, null, 2) : result.detection);
}
