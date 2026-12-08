import { optimizeVideo } from '../video-engine/src/optimizer.js';

try {
  const result = await optimizeVideo(process.argv[2], process.argv[3]);
  console.log(JSON.stringify(result));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
