import {buildNova,memoryWriter,readMovie,type Writer} from './nova.mjs';
import {transformSDR} from './transform.mjs';
import {inspectCapabilities,normalizeAAC,validateDecode} from './codecs.mjs';
let controller:AbortController|undefined;const temporary=new Set<string>();
async function remove(){for(const name of temporary){try{await (await navigator.storage.getDirectory()).removeEntry(name)}catch{}temporary.delete(name)}}
async function writer(id:string):Promise<Writer>{
 if(!navigator.storage?.getDirectory)return memoryWriter();
 let root;try{root=await navigator.storage.getDirectory()}catch{return memoryWriter()}
 const name='jerung-'+id+'.mp4';temporary.add(name);
 const handle=await root.getFileHandle(name,{create:true});if(typeof handle.createWritable!=='function'){await root.removeEntry(name).catch(()=>{});temporary.delete(name);return memoryWriter()}const stream=await handle.createWritable();
 let closed=false,parts:(Blob|Uint8Array)[]=[],size=0;async function flush(){if(parts.length){await stream.write(new Blob(parts));parts=[];size=0}}return {async write(b){parts.push(b);size+=b instanceof Blob?b.size:b.length;if(size>=1024*1024)await flush()},async finish(){await flush();await stream.close();closed=true;return handle.getFile()},async abort(){if(!closed)await stream.abort().catch(()=>{});await remove()}};
}
self.onmessage=async({data})=>{
 if(data.type==='cancel'){controller?.abort();return}
 if(data.type==='cleanup'){await remove();self.postMessage({type:'cleaned'});return}
 if(data.type==='inspect'){self.postMessage({type:'capabilities',capabilities:await inspectCapabilities(data.file)});return}
 if(data.type!=='process'||controller)return;
 controller=new AbortController();
 try{const {file,permit,id,method,codecMode,target}=data;if(!/^[a-f0-9-]{36}$/.test(id)||typeof permit!=='string'||!permit||!['jerung','resolution'].includes(method)||!['original','optimized'].includes(codecMode))throw Error('Invalid local job');
 const caps=await inspectCapabilities(file);if(!caps.original||(codecMode==='optimized'&&!caps.optimized)||(method==='resolution'&&!caps.resolutions.includes(target)))throw Error('Unsupported on this device');
 const signal=controller.signal;const initial=await readMovie(file);const reencode=method==='resolution'||(codecMode==='optimized'&&['avc1','avc3'].includes(initial.tracks[0].entry[0].type));
 const base=reencode?await transformSDR(file,await writer(id+'-encoded'),method==='resolution'?target:undefined,signal):file;
 const m=await readMovie(base),a=m.tracks[1];const auxiliary=a.scale===44100?await normalizeAAC(a,signal):undefined;
 const output=await buildNova(base,await writer(id),{auxiliary,signal,onProgress:percent=>self.postMessage({type:'progress',percent})});
 await validateDecode(output,signal);signal.throwIfAborted();self.postMessage({type:'done',output});
 }catch(e){await remove();self.postMessage({type:'error',message:String(e)})}finally{controller=undefined}
};
