import {boxes,box,concat,readMovie,muxTransform,type Track,type Sample,type Writer,type Bytes} from './nova.mjs';
import {decodeVideo,videoConfig,sampleTimes,backpressure,bounded,probeVideoInput} from './codecs.mjs';
import {sourceColor,PQ,colorBox,convertFrame,makeFrame,sameColor,type Color} from './color.mjs';
import {sampleSpool} from './spool.mjs';
import {inspectPacket,inspectHVCC,staticSEI,compareStatic,type StaticHDR} from './hevc-metadata.mjs';
export const targets=['720p','1080p','1440p','2160p'];
export type Operation='optimized'|'resolution'|'hdr';
export function dimensions(t:Track,target?:string){const {codedWidth:w,codedHeight:h}=videoConfig(t);const children=boxes(t.entry[0].data.subarray(78));const pasp=children.find(b=>b.type==='pasp')?.data;const square=!pasp||new DataView(pasp.buffer,pasp.byteOffset).getUint32(0)===new DataView(pasp.buffer,pasp.byteOffset).getUint32(4);
 if(!square||children.some(b=>b.type==='clap'))throw Error('Unsupported display geometry');if(!target)return {width:w,height:h};
 if(!targets.includes(target))throw Error('Invalid resolution');const short=Number(target.slice(0,-1)),long=Math.round(short*16/9),ratio=w/h,maxW=w>=h?long:short,maxH=w>=h?short:long;
 const width=Math.max(2,Math.round(Math.min(maxW,maxH*ratio)/2)*2);return {width,height:Math.max(2,Math.round(width/ratio/2)*2)};
}
export function transformPlan(t:Track,operation:Operation,target?:string){
 const input=sourceColor(t),output=operation==='hdr'?PQ:input,geometry=dimensions(t,operation==='resolution'?target:undefined),{width,height}=geometry;
 const duration=t.timing.reduce((n,r)=>n+r[0]*r[1],0)/t.scale,fps=t.samples.length/duration;
 if(width%2||height%2||width*height>3840*2160||fps<=0||fps>120)throw Error('Unsupported output geometry');
 if(operation==='optimized'&&input.transfer!=='bt709')throw Error('HDR AVC optimization unsupported');
 const inputRate=t.samples.reduce((n,s)=>n+s.size,0)*8/duration,px=width*height*fps,density=inputRate/(videoConfig(t).codedWidth*videoConfig(t).codedHeight*fps);
 // Coarse complexity proxy: don't cut already-efficient video by a fixed percentage.
 const factor=Math.min(1.8,Math.max(.75,Math.sqrt(density/.12))),base=px*(fps>=50?.095:.12)*factor*(output.depth===10?1.25:1);
 const bitrate=Math.round(Math.max(250000,operation==='optimized'?Math.min(inputRate,Math.max(inputRate*.60,base)):base));
 const level=px<=55296000&&width*height<=2228224?120:px<=133693440&&width*height<=2228224?123:px<=267386880?150:px<=534773760?153:156;
 const config={codec:'hvc1.'+(output.depth===10?'2.4':'1.6')+'.L'+level+'.B0',width,height,bitrate,framerate:fps,bitrateMode:'variable',hardwareAcceleration:'prefer-hardware',latencyMode:'quality',hevc:{format:'hevc'}};
 const copy=operation==='hdr'&&input.transfer==='pq'||operation==='resolution'&&width===videoConfig(t).codedWidth&&height===videoConfig(t).codedHeight;
 return {input,output:copy?input:output,config,copy};
}
function verifyDescription(d:Bytes,depth:number){if(d.length<23||d[0]!==1||(d[1]&31)!==(depth===10?2:1)||(d[17]&7)!==depth-8||(d[18]&7)!==depth-8||(d[16]&3)!==1||(d[21]&3)!==3)throw Error('Unexpected HEVC profile/bit depth/chroma/length size')}
function configBytes(raw:any){return new Uint8Array(raw instanceof ArrayBuffer?raw:raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength))}
function verifyColorAndSize(f:VideoFrame,c:Color,w:number,h:number){if(f.displayWidth!==w||f.displayHeight!==h||!sameColor(f.colorSpace,c))throw Error('Encoded video color or geometry mismatch');if(c.depth===10&&f.format!=='I420P10')throw Error('Decoded output is not 10-bit')}
const sourceProbes=new WeakMap<Track,Map<string,Promise<boolean>>>();
export async function canTransform(t:Track,operation:Operation,target?:string,actual=true){
 try{
  const {config,output,copy}=transformPlan(t,operation,target);
  if(copy)return true;
  if(typeof VideoEncoder==='undefined'||typeof VideoFrame==='undefined'||!(await bounded(VideoEncoder.isConfigSupported(config),2500)).supported)return false;
  if(!actual)return true;
  const sourceMode=operation==='optimized'?'direct':'planar';
  let cache=sourceProbes.get(t);if(!cache){cache=new Map();sourceProbes.set(t,cache)}
  if(!cache.has(sourceMode))cache.set(sourceMode,probeVideoInput(t,sourceMode));
  if(!await cache.get(sourceMode))return false;
  // Verify exact resolution, HEVC profile, decoder configuration and native
  // color path by encoding and decoding one real planar sample, not just API
  // presence. No source bytes or user video are uploaded.
  let error:unknown,desc:Bytes|undefined,chunk:any,decoded=0,enc:VideoEncoder|undefined,dec:VideoDecoder|undefined,verifiedPixels:Promise<void>|undefined;
  try{
   const n=config.width*config.height,raw=output.depth===10?new Uint16Array(n*3/2):new Uint8Array(n*3/2);const scale=output.depth===10?4:1;
   for(let y=0;y<config.height;y++)for(let x=0;x<config.width;x++)raw[y*config.width+x]=scale*(y<config.height/2?(x<config.width/2?32:96):(x<config.width/2?160:224));raw.fill(output.depth===10?512:128,n);
   enc=new VideoEncoder({output:(ch,meta)=>{chunk=ch;if(meta.decoderConfig?.description)desc=configBytes(meta.decoderConfig.description)},error:e=>error=e});
   enc.configure(config);const frame=makeFrame(raw,config.width,config.height,output,0,Math.round(1e6/config.framerate));try{enc.encode(frame,{keyFrame:true})}finally{frame.close()}
   await bounded(enc.flush(),3500);if(error||!desc||!chunk||chunk.type!=='key')return false;verifyDescription(desc,output.depth);
   dec=new VideoDecoder({output:f=>{verifiedPixels=(async()=>{try{verifyColorAndSize(f,output,config.width,config.height);
     const buffer=new ArrayBuffer(f.allocationSize()),layout=await f.copyTo(buffer),luma=output.depth===10?new Uint16Array(buffer):new Uint8Array(buffer),bytes=output.depth===10?2:1;
     for(let j=0;j<4;j++){const x=Math.floor(config.width*(j%2?.75:.25)),y=Math.floor(config.height*(j>=2?.75:.25)),value=luma[layout[0].offset/bytes+y*layout[0].stride/bytes+x];if(Math.abs(value-(32+64*j)*scale)>12*scale)throw Error('Native planar encoder pixel probe mismatch')}
     decoded++}catch(e){error=e}finally{f.close()}})()},error:e=>error=e});
   const header=t.entry[0].data.slice(0,78),dv=new DataView(header.buffer);dv.setUint16(24,config.width);dv.setUint16(26,config.height);const entry={type:'hvc1',data:concat(header,box('hvcC',desc),colorBox(output))};
   const {range,...decode}=videoConfig({...t,entry:[entry]});dec.configure(decode);dec.decode(chunk);await bounded(dec.flush(),3500);if(verifiedPixels)await bounded(verifiedPixels,2000);return !error&&decoded===1;
  }finally{if(enc&&enc.state!=='closed')enc.close();if(dec&&dec.state!=='closed')dec.close()}
 }catch{return false}
}
export async function transformVideo(file:Blob,writer:Writer,spoolWriter:Writer,operation:Operation,target:string|undefined,signal?:AbortSignal){
 const {tracks}=await readMovie(file),v=tracks[0],{input,output,config,copy}=transformPlan(v,operation,target);
 if(copy){await spoolWriter.abort();await writer.abort();return file}
 if(!await canTransform(v,operation,target,false))throw Error('HEVC encoder unsupported');
 const times=sampleTimes(v),lookup=new Map(times.map(t=>[t.timestamp,t]));if(lookup.size!==times.length)throw Error('Ambiguous frame timestamps');
 const source=videoConfig(v),hevc=!['avc1','avc3'].includes(v.entry[0].type),metadata:StaticHDR=new Map(),encodedMeta:StaticHDR=new Map();
 if(hevc)inspectHVCC(source.description,metadata);
 const lengthSize=(source.description[hevc?21:4]&3)+1,spool=sampleSpool(spoolWriter,16);
 let failure:Error|undefined,description:Bytes|undefined;const encodedTimes:number[]=[],sync:number[]=[];
 const encoder=new VideoEncoder({output:(chunk,meta)=>{try{const b=new Uint8Array(chunk.byteLength);chunk.copyTo(b);if(meta.decoderConfig?.description){const next=configBytes(meta.decoderConfig.description);if(description&&(next.length!==description.length||next.some((n,i)=>n!==description![i])))throw Error('Video configuration changed midstream');description=next;verifyDescription(description,output.depth)}
 if(!description)throw Error('Missing encoder configuration');inspectPacket(b,4,true,encodedMeta);if(chunk.type==='key')sync.push(encodedTimes.length+1);encodedTimes.push(chunk.timestamp);spool.push(b);
 }catch(e){failure=e as Error}},error:e=>{failure=e}});
 let frame=0;
 try{
 encoder.configure(config);
 await decodeVideo(v,async f=>{signal?.throwIfAborted();if(failure)throw failure;await backpressure(encoder,'encodeQueueSize',signal);await spool.drain();
  const timing=lookup.get(f.timestamp);if(!timing||!sameColor(f.colorSpace,input))throw Error('Decoded timestamp/color mismatch');
  let transformed:VideoFrame|undefined;try{
   if(operation==='resolution'||operation==='hdr')transformed=await convertFrame(f,config.width,config.height,input,output,timing.duration);
   encoder.encode(transformed??f,{keyFrame:frame++%Math.max(1,Math.round(config.framerate))===0});
  }finally{transformed?.close()}
 },signal,b=>inspectPacket(b,lengthSize,hevc,metadata));
 await bounded(encoder.flush());if(failure)throw failure;let samples=await spool.finish();
 if(!description||samples.length!==times.length||new Set(encodedTimes).size!==times.length||sync[0]!==1||encodedTimes.some(n=>!lookup.has(n)))throw Error('Encoder dropped or changed timestamps');
 inspectHVCC(description,encodedMeta);compareStatic(metadata,encodedMeta);
 const sourceStatic=boxes(v.entry[0].data.subarray(78)).filter(b=>['mdcv','clli'].includes(b.type));
 if(input.transfer!==output.transfer&&(metadata.size||sourceStatic.length))throw Error('HDR source metadata cannot be carried across transfer conversion');
 if(input.transfer==='bt709'&&(metadata.size||sourceStatic.length))throw Error('Unexpected static HDR metadata in SDR source');
 if(metadata.size){const missing=new Map([...metadata].filter(([k])=>!encodedMeta.has(k))),sei=staticSEI(missing,4),key=new Set(sync);if(sei.length)for(let i=0;i<samples.length;i++){if(!key.has(i+1))continue;signal?.throwIfAborted();const s=samples[i],raw=new Uint8Array(await s.blob.arrayBuffer()),dv=new DataView(raw.buffer);let p=0;while(p+4<raw.length){const n=dv.getUint32(p),type=(raw[p+4]>>1)&63;if(!n||p+4+n>raw.length)throw Error('Invalid encoded NAL');if(type<=31)break;p+=4+n}if(p+4>=raw.length)throw Error('Keyframe has no VCL');samples[i]={...s,size:s.size+sei.length,blob:new Blob([s.blob.slice(0,p),sei,s.blob.slice(p)])}}}
 // Exact source clock ticks; no timestamp round-trip accumulation.
 let dts=0;const timing:number[][]=[],composition:number[][]=[];const run=(a:number[][],n:number)=>{if(a.at(-1)?.[1]===n)a.at(-1)![0]++;else a.push([1,n])};
 for(const ts of encodedTimes){const z=lookup.get(ts)!;run(timing,z.ticks);run(composition,z.pts-dts);dts+=z.ticks}
 if(dts!==v.timing.reduce((n,r)=>n+r[0]*r[1],0))throw Error('Video duration changed');
 const header=v.entry[0].data.slice(0,78),dv=new DataView(header.buffer);dv.setUint16(24,config.width);dv.setUint16(26,config.height);
 const entry={type:'hvc1',data:concat(header,box('hvcC',description),colorBox(output),...sourceStatic.map(b=>box(b.type,b.data)))};
 const result=await muxTransform(file,writer,{samples,entry,timing,composition,sync,width:config.width,height:config.height},signal);
 const outTrack=(await readMovie(result)).tracks[0],actual=sampleTimes(outTrack).map(t=>t.pts+':'+t.ticks).sort(),expected=times.map(t=>t.pts+':'+t.ticks).sort();if(actual.length!==expected.length||actual.some((n,i)=>n!==expected[i]))throw Error('Presentation timing changed');
 await decodeVideo(outTrack,f=>verifyColorAndSize(f,output,config.width,config.height),signal);
 return result;
 }catch(e){await writer.abort();await spool.abort();throw e}finally{if(encoder.state!=='closed')encoder.close()}
}
