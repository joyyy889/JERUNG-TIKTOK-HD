import {boxes,box,concat,u16,U,readMovie,muxTransform,type Track,type Sample,type Writer,type Bytes} from './nova.mjs';
import {decodeVideo,videoConfig,sampleTimes} from './codecs.mjs';
export const targets=['720p','1080p','1440p','2160p'];
function color(t:Track){return boxes(t.entry[0].data.subarray(78)).find(b=>b.type==='colr')?.data}
export function dimensions(t:Track,target?:string){const {codedWidth:w,codedHeight:h}=videoConfig(t);const children=boxes(t.entry[0].data.subarray(78));const pasp=children.find(b=>b.type==='pasp')?.data;const square=!pasp||new DataView(pasp.buffer,pasp.byteOffset).getUint32(0)===new DataView(pasp.buffer,pasp.byteOffset).getUint32(4);
 // Reject non-square or cropped sources until exact display geometry is validated.
 if(!square||children.some(b=>b.type==='clap'))throw Error('Unsupported display geometry');
 if(!target)return {width:w,height:h};
 const short=Number(target.slice(0,-1)),long=Math.round(short*16/9),ratio=w/h,maxW=w>=h?long:short,maxH=w>=h?short:long;
 const width=Math.max(2,Math.round(Math.min(maxW,maxH*ratio)/2)*2);
 return {width,height:Math.max(2,Math.round(width/ratio/2)*2)};
}
export function encoderConfig(t:Track,target?:string){
 const input=videoConfig(t),c=color(t);
 // Only explicit BT.709 SDR, no HDR conversion through a canvas.
 if(input.range!=='sdr'||!c||u16(c,4)!==1||u16(c,6)!==1||u16(c,8)!==1)throw Error('Color-safe transformation unavailable');
 const {width,height}=dimensions(t,target),seconds=t.timing.reduce((n,r)=>n+r[0]*r[1],0)/t.scale,fps=t.samples.length/seconds;
 if(width%2||height%2||fps<=0||fps>120)throw Error('Unsupported output geometry');
 const inputRate=t.samples.reduce((n,s)=>n+s.size,0)*8/seconds,pixelRate=width*height*fps,density=fps>=50?.095:.12;
 const bitrate=Math.round(Math.max(250000,target?pixelRate*density:Math.min(inputRate,pixelRate*density)));
 return {codec:'hvc1.1.6.L153.B0',width,height,bitrate,framerate:fps,bitrateMode:'variable',hardwareAcceleration:'prefer-hardware',latencyMode:'realtime',hevc:{format:'hevc'}};
}
export async function canTransform(t:Track,target?:string){try{return typeof VideoEncoder!=='undefined'&&(!target||typeof OffscreenCanvas!=='undefined')&&(await VideoEncoder.isConfigSupported(encoderConfig(t,target))).supported===true}catch{return false}}
export async function transformSDR(file:Blob,writer:Writer,target:string|undefined,signal?:AbortSignal){
 const {tracks}=await readMovie(file),v=tracks[0],config=encoderConfig(v,target);if(!await canTransform(v,target))throw Error('HEVC encoder unsupported');
 const times=sampleTimes(v),lookup=new Map(times.map(t=>[t.timestamp,t]));if(lookup.size!==times.length)throw Error('Ambiguous frame timestamps');
 const canvas=target?new OffscreenCanvas(config.width,config.height):null,ctx=canvas?.getContext('2d',{alpha:false});if(canvas&&!ctx)throw Error('Scaling unavailable');
 let failure:Error|undefined,description:Bytes|undefined,bytes=0;
 const samples:Sample[]=[],encodedTimes:number[]=[],sync:number[]=[];
 const encoder=new VideoEncoder({output:(chunk,meta)=>{try{const b=new Uint8Array(chunk.byteLength);chunk.copyTo(b);bytes+=b.length;if(bytes>96*1024*1024)throw Error('Encoded intermediate memory budget exceeded');if(meta.decoderConfig?.description){const d=meta.decoderConfig.description;const next=new Uint8Array(d instanceof ArrayBuffer?d:d.buffer.slice(d.byteOffset,d.byteOffset+d.byteLength));if(description&&(next.length!==description.length||next.some((n,i)=>n!==description![i])))throw Error('Video configuration changed midstream');description=next}
 if(chunk.type==='key')sync.push(samples.length+1);encodedTimes.push(chunk.timestamp);samples.push({offset:0,size:b.length,desc:1,blob:new Blob([b])});
 }catch(e){failure=e as Error}},error:e=>{failure=e}});
 let frame=0;try{encoder.configure(config);await decodeVideo(v,f=>{signal?.throwIfAborted();if(failure)throw failure;if(encoder.encodeQueueSize>8)throw Error('Device encoder cannot keep up');if(!lookup.has(f.timestamp))throw Error('Decoded timestamp mismatch');
 // Do not retag color: scaling is allowed only on BT.709 input, and the
 // encoder's resulting decodable color configuration is checked below.
 let resized:VideoFrame|undefined;try{if(ctx&&canvas){ctx.drawImage(f,0,0,config.width,config.height);resized=new VideoFrame(canvas,{timestamp:f.timestamp,duration:lookup.get(f.timestamp)!.duration})}
 encoder.encode(resized??f,{keyFrame:frame++%Math.max(1,Math.round(config.framerate))===0})}finally{resized?.close()}
 },signal);let timer;try{await Promise.race([encoder.flush(),new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('Encoder timeout')),30000))])}finally{clearTimeout(timer)}
 if(failure)throw failure;if(!description||samples.length!==times.length||new Set(encodedTimes).size!==times.length||sync[0]!==1||encodedTimes.some(n=>!lookup.has(n)))throw Error('Encoder dropped or changed frame timestamps');
 // Preserve exact source timescale. Reconstruct decode order and signed CTS.
 let dts=0;const timing:number[][]=[],composition:number[][]=[];const run=(a:number[][],n:number)=>{if(a.at(-1)?.[1]===n)a.at(-1)![0]++;else a.push([1,n])};
 for(const ts of encodedTimes){const dur=Math.round(lookup.get(ts)!.duration*v.scale/1e6),pts=Math.round(ts*v.scale/1e6);if(dur<=0)throw Error('Invalid encode duration');run(timing,dur);run(composition,pts-dts);dts+=dur}
 if(dts!==v.timing.reduce((n,r)=>n+r[0]*r[1],0))throw Error('Video duration changed');
 if(description[0]!==1||(description[17]&7)!==0)throw Error('Unexpected HEVC configuration');
 const header=v.entry[0].data.slice(0,78),dv=new DataView(header.buffer);dv.setUint16(24,config.width);dv.setUint16(26,config.height);
 const entry={type:'hvc1',data:concat(header,box('hvcC',description),box('colr',color(v)!))};
 const output=await muxTransform(file,writer,{samples,entry,timing,composition,sync,width:config.width,height:config.height},signal);
 const outTrack=(await readMovie(output)).tracks[0];
 const actual=sampleTimes(outTrack).map(t=>t.timestamp+':'+t.duration).sort(),expected=times.map(t=>t.timestamp+':'+t.duration).sort();if(actual.some((n,i)=>n!==expected[i]))throw Error('Presentation timing changed');
 await decodeVideo(outTrack,f=>{if(f.codedWidth<config.width||f.codedHeight<config.height||f.displayWidth!==config.width||f.displayHeight!==config.height||f.colorSpace.primaries!=='bt709'||f.colorSpace.transfer!=='bt709'||f.colorSpace.matrix!=='bt709'||f.colorSpace.fullRange!==Boolean(color(v)![10]&128))throw Error('Transformed color or geometry mismatch')},signal);
 return output;
 }catch(e){await writer.abort();throw e}finally{if(encoder.state!=='closed')encoder.close()}
}
