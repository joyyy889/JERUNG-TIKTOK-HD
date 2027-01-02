// Experimental same-worker bridge: no server execution, URLs or fallback.
// The Python engine is unmodified; only its subprocess transport is adapted.
export const MAX_INPUT_BYTES = 32 * 1024 * 1024;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const ROOT = '/job/';
const CAPTURE = '/job/__stdout';
function filePath(p) {
  if (typeof p !== 'string' || !p.startsWith(ROOT) || p.split('/').some(s => s === '..' || s === '.'))
    throw Error('WASM bridge rejected out-of-job file path');
  return p;
}
function bounded(bytes) {
  if (bytes.byteLength > MAX_FILE_BYTES) throw Error('WASM parity lab file budget exceeded');
  return bytes;
}
export function createRun(core, pyFS) {
  return (encoded) => {
    const [tool, ...argv] = JSON.parse(encoded);
    if (!['ffmpeg','ffprobe'].includes(tool) || argv.some(x=>typeof x!=='string'))
      throw Error('Unsupported WASM command');
    const version = argv.length === 1 && argv[0] === '-version';
    const inputs = [];
    let output;
    let capture = false;
    const args = argv.slice();
    if (!version) {
      if (tool === 'ffprobe') {
        const input = filePath(args.at(-1));
        inputs.push(input);
        args.splice(args.length-1, 0, '-o', CAPTURE);
        output = CAPTURE; capture = true;
      } else {
        for (let i=0; i<args.length; i++) {
          if (args[i] !== '-i') continue;
          const value = args[++i];
          if (value === 'anullsrc=r=48000:cl=stereo') continue;
          inputs.push(filePath(value));
        }
        if (args.at(-1) === '-') {
          args[args.length-1] = CAPTURE;
          output=CAPTURE; capture=true;
        } else output = filePath(args.at(-1));
      }
    }
    const paths = new Set([...inputs, ...(output ? [output] : [])]);
    let messages=[], errors=[];
    try {
      for (const p of paths) core.FS.mkdirTree(p.substring(0,p.lastIndexOf('/')));
      for (const p of new Set(inputs)) core.FS.writeFile(p,bounded(pyFS.readFile(p)));
      core.setLogger(({type,message})=>{(type==='stdout'?messages:errors).push(message)});
      core.setTimeout(900000);
      const rc = tool==='ffmpeg' ? core.exec(...args) : core.ffprobe(...args);
      if (rc!==0) throw Error(tool+' WASM exit '+rc+': '+errors.join('\n').slice(-2500)+'; stdout='+messages.join('\n').slice(-500)+'; output exists='+!!(output&&core.FS.analyzePath(output).exists));
      if (version) return new TextEncoder().encode(messages.join('\n')+'\n');
      const result=bounded(core.FS.readFile(output));
      if (capture) return result;
      pyFS.writeFile(output,result);
      return new Uint8Array();
    } finally {
      for (const p of paths) { try {core.FS.unlink(p)} catch {} }
      core.reset();
      core.setLogger(()=>{});
    }
  };
}
