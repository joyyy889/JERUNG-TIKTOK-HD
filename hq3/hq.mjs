import { writeSync } from 'node:fs';
import { optimizeVideo } from '../video-engine/src/optimizer.js';

try {
  const result = await optimizeVideo(process.argv[2], process.argv[3], { experimentalValidation: true });
  writeSync(1, JSON.stringify(result) + '\n');
} catch (error) {
  writeSync(2, error.message + '\n');
  process.exitCode = 1;
}
