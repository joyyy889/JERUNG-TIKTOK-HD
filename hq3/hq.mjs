import { optimizeVideo } from '../video-engine/src/optimizer.js';
const result = await optimizeVideo(process.argv[2], process.argv[3]);
console.log(JSON.stringify(result));
