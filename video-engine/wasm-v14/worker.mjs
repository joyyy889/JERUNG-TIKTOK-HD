import {loadPyodide} from './node_modules/pyodide/pyodide.mjs';
import createFFmpegCore from './node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.js';
import {createRun,MAX_INPUT_BYTES} from './bridge.mjs';
let used=false;
self.onmessage=async ({data})=>{
  if(used)return;
  used=true;
  try{
    if(!(data.input instanceof ArrayBuffer)||data.input.byteLength>MAX_INPUT_BYTES||!data.input.byteLength)
      throw Error('Isolated WASM lab input must be 1–32 MiB');
    const start=performance.now();
    const py=await loadPyodide({indexURL:new URL('./node_modules/pyodide/',import.meta.url).href});
    await py.loadPackage('numpy');
    const core=await createFFmpegCore();
    py.FS.mkdir('/engine');py.FS.mkdir('/job');
    for (const name of ['new_jerung.py','mp4_core.py','shared_audio.py','video_normalization.py']) {
      const r=await fetch(new URL('../src/new-jerung-v14/'+name,import.meta.url));
      if(!r.ok)throw Error('Missing authoritative V1.4 module: '+name);
      py.FS.writeFile('/engine/'+name,new Uint8Array(await r.arrayBuffer()));
    }
    py.FS.writeFile('/job/input.mp4',new Uint8Array(data.input));
    const command=createRun(core,py.FS);
    // Verify that the isolated FFprobe transport still fails closed for
    // invalid media before trusting a normal numeric return value.
    py.FS.writeFile('/job/invalid.mp4',new Uint8Array([0,1,2,3]));
    let rejected=false;
    try{command(JSON.stringify(['ffprobe','-v','error','-show_format','-of','json','/job/invalid.mp4']))}
    catch{rejected=true}finally{py.FS.unlink('/job/invalid.mp4')}
    if(!rejected)throw Error('WASM FFprobe accepted an invalid media fixture');
    py.registerJsModule('jerung_wasm_host',{run:command});
    const adapter=await fetch(new URL('./runtime.py',import.meta.url));
    if(!adapter.ok)throw Error('Missing WASM runtime adapter');
    py.runPython(await adapter.text());
    const initMs=performance.now()-start;
    const report=JSON.parse(py.runPython('json.dumps(new_jerung.process("/job/input.mp4","/job/output.mp4","/job/report.json"))'));
    const output=py.FS.readFile('/job/output.mp4');
    if(report.status!=='PASS')throw Error('WASM strict validation failed');
    self.postMessage({type:'candidate',report,output:output.buffer,initMs,elapsedMs:performance.now()-start},[output.buffer]);
  }catch(e){self.postMessage({type:'error',message:String(e).slice(-6000)})}
};
// Lab worker only. The caller must terminate it on completion, timeout or
// cancel. No element of the production worker imports this module.
