import {sourceColor,sameColor} from './color.mjs';
import {StereoResampler} from './resample.mjs';
import {sampleSpool} from './spool.mjs';
import {boxes,get,box,concat,U,u16,u32,rows,readMovie,TAIL,type Track,type Sample,type Auxiliary,type Bytes,type Writer,memoryWriter} from './nova.mjs';
const hex=(n:number)=>n.toString(16).padStart(2,'0');
export function audioConfig(entry:{type:string;data:Bytes},rate:number){
 const data=entry.data;if(entry.type!=='mp4a'||u16(data,8)!==0)throw Error('Unsupported AAC sample entry');
 const esds=get(data.subarray(28),'esds');
 // ISO 14496-1 descriptors: ES -> DecoderConfig -> DecoderSpecificInfo.
 function find(start:number,end:number):Bytes|undefined{
  for(let p=start;p<end;){const tag=esds[p++];let n=0,i=0,x;do{if(p>=end||++i>4)throw Error('Invalid ES descriptor');x=esds[p++];n=n*128+(x&127)}while(x&128);
   const next=p+n;if(next>end)throw Error('Invalid ES descriptor bounds');
   if(tag===5)return esds.slice(p,next);
   if(tag===3){const flags=esds[p+2];let s=p+3;if(flags&128)s+=2;if(flags&64)s+=1+esds[s];if(flags&32)s+=2;const result=find(s,next);if(result)return result}
   if(tag===4){if(esds[p]!==0x40)throw Error('Not MPEG-4 AAC');const result=find(p+13,next);if(result)return result}p=next;
  }
 }
 const description=find(4,esds.length);if(!description||description[0]>>3!==2)throw Error('Requires AAC-LC');
 const frequency=((description[0]&7)<<1)|(description[1]>>7);
 if(frequency!==(rate===48000?3:4))throw Error('AAC clock mismatch');
 return {codec:'mp4a.40.2',sampleRate:rate,numberOfChannels:2,description};
}
export function videoConfig(t:Track){
 const e=t.entry[0],data=e.data,children=boxes(data.subarray(78)),avc=['avc1','avc3'].includes(e.type);
 const description=get(data.subarray(78),avc?'avcC':'hvcC');let codec;
 if(avc)codec=e.type+'.'+[description[1],description[2],description[3]].map(hex).join('');
 else{const p=description[1],compat=u32(description,2);let r=0;for(let i=0;i<32;i++)r=(r*2+((compat>>>i)&1))>>>0;
  const constraints=Array.from(description.subarray(6,12));while(constraints.at(-1)===0)constraints.pop();
  codec=(e.type==='hev1'?'hev1':'hvc1')+'.'+(['','A','B','C'][p>>6])+(p&31)+'.'+r.toString(16)+'.'+(p&32?'H':'L')+description[12]+(constraints.length?'.'+constraints.map(hex).join('.'):'');
 }
 const codedWidth=u16(data,24),codedHeight=u16(data,26);
 if(!codedWidth||!codedHeight||codedWidth*codedHeight>4096*4096)throw Error('Unsupported coded dimensions');
 const colr=children.find(x=>x.type==='colr')?.data;
 const range=children.some(x=>['dvcC','dvvC','dvwC','mdcv','clli'].includes(x.type))||(avc&&![66,77,88,100].includes(description[1]))||(!avc&&(description[17]&7)>0)||!colr||String.fromCharCode(...colr.subarray(0,4))!=='nclx'||[16,18].includes(u16(colr,6))?'unknown-or-hdr':'sdr';
 return {codec,codedWidth,codedHeight,description,range};
}
type Timed={timestamp:number;duration:number;pts:number;ticks:number;key:boolean};
export function sampleTimes(t:Track):Timed[]{
 const result:Timed[]=[],ctts=boxes(t.table).find(b=>b.type==='ctts'),stss=boxes(t.table).find(b=>b.type==='stss');
 const sync=stss?new Set(rows(stss.data,1).map(r=>r[0])):null;
 const composition=ctts?rows(ctts.data,2):[[t.samples.length,0]];
 if(composition.reduce((n,r)=>n+r[0],0)!==t.samples.length)throw Error('Invalid composition timing');
 let dts=0,ci=0,left=composition[0][0],i=0;for(const [n,d] of t.timing)for(let j=0;j<n;j++){
  if(left===0){ci++;left=composition[ci][0]}left--;let c=composition[ci][1];if(ctts?.data[0]===1)c=c|0;
  const timestamp=Math.round((dts+c)*1e6/t.scale),duration=Math.round((dts+d)*1e6/t.scale)-Math.round(dts*1e6/t.scale);
  result.push({timestamp,duration,pts:dts+c,ticks:d,key:!sync||sync.has(++i)});dts+=d;
 }return result;
}
const pause=()=>new Promise(r=>setTimeout(r,4));
export async function backpressure(codec:any,property:string,signal?:AbortSignal){const end=Date.now()+30000;while(codec[property]>4){signal?.throwIfAborted();if(Date.now()>end||codec.state==='closed')throw Error('Codec stalled');await pause()}}
export async function bounded<T>(p:Promise<T>,ms=30000):Promise<T>{let timer:any;try{return await Promise.race([p,new Promise<T>((_,reject)=>timer=setTimeout(()=>reject(Error('Codec timeout')),ms))])}finally{clearTimeout(timer)}}
// Serial consumption with bounded queued native frames. Backpressure waits
// for the encoder / OPFS rather than dropping frames or re-encoding again.
async function decodeTrack(t:Track,consume:(f:any)=>void|Promise<void>,video:boolean,signal?:AbortSignal,inspect?:(bytes:Bytes)=>void){
 let failure:Error|undefined,count=0,frames=0,desc=0,pending=0,chain=Promise.resolve();const times=sampleTimes(t);
 const output=(f:any)=>{if(failure||pending>=(video?6:16)){f.close();failure??=Error('Decoded frame queue budget exceeded');return}pending++;
  chain=chain.then(async()=>{try{signal?.throwIfAborted();if(failure)return;if(!video&&(f.sampleRate!==t.scale||f.numberOfChannels!==2))throw Error('Decoded audio configuration mismatch');await consume(f);count++;if(!video)frames+=f.numberOfFrames}catch(e){failure=e as Error}finally{pending--;f.close()}});
 };
 const error=(e:Error)=>{failure=e};
 const decoder=video?new VideoDecoder({output,error}):new AudioDecoder({output,error});
 try{
  if(video){const {range,...config}=videoConfig(t);if(!(await bounded(VideoDecoder.isConfigSupported(config))).supported)throw Error('Video decode unsupported');decoder.configure(config)}
  for(let i=0;i<t.samples.length;i++){
   signal?.throwIfAborted();if(failure)throw failure;await backpressure(decoder,'decodeQueueSize',signal);await bounded(chain);
   const s=t.samples[i],z=times[i];if(s.size>32*1024*1024)throw Error('Compressed sample budget exceeded');
   if(!video&&s.desc!==desc){if(desc){await bounded(decoder.flush());await bounded(chain)}const config=audioConfig(t.entry[s.desc-1],t.scale);if(!(await bounded(AudioDecoder.isConfigSupported(config))).supported)throw Error('AAC description unsupported');decoder.configure(config);desc=s.desc}
   const data=await s.blob.arrayBuffer();inspect?.(new Uint8Array(data));decoder.decode(video?new EncodedVideoChunk({type:z.key?'key':'delta',timestamp:z.timestamp,duration:z.duration,data}):new EncodedAudioChunk({type:'key',timestamp:z.timestamp,duration:z.duration,data}));
  }
  await bounded(decoder.flush());await bounded(chain);if(failure)throw failure;
  if(video?count!==t.samples.length:frames!==t.samples.length*1024)throw Error(video?'Decoded frame count mismatch':'Decoded AAC sample count mismatch');
 }finally{if(decoder.state!=='closed')decoder.close();await chain}
}
export const decodeVideo=(t:Track,consume:(f:VideoFrame)=>void|Promise<void>,signal?:AbortSignal,inspect?:(bytes:Bytes)=>void)=>decodeTrack(t,consume,true,signal,inspect);
export const decodeAudio=(t:Track,consume:(f:AudioData)=>void|Promise<void>,signal?:AbortSignal)=>decodeTrack(t,consume,false,signal);
export async function validateDecode(output:Blob,signal?:AbortSignal){const {tracks}=await readMovie(output,true);await decodeVideo(tracks[0],()=>{},signal);await decodeAudio(tracks[1],()=>{},signal);await decodeAudio(tracks[2],()=>{},signal);await decodeAudio(tracks[3],()=>{},signal);}
function aacEntry(t:Track,description:Bytes,bitrate:number){
 if(description[0]!==0x11||(description[1]&0xf8)!==0x90)throw Error('Expected stereo AAC-LC 48 kHz ASC');
 const desc=(tag:number,b:Bytes)=>{if(b.length>127)throw Error('AAC descriptor too long');return concat(Uint8Array.of(tag,b.length),b)};
 const dc=desc(4,concat(Uint8Array.of(0x40,0x15,0,0,0),U(bitrate),U(bitrate),desc(5,description)));
 const es=box('esds',concat(U(0),desc(3,concat(Uint8Array.of(0,2,0),dc,desc(6,Uint8Array.of(2))))));
 const head=t.entry[0].data.slice(0,28);new DataView(head.buffer).setUint32(24,48000*65536);
 return {type:'mp4a',data:concat(head,es)};
}
function encoderConfig(t:Track){const duration=t.timing.reduce((n,r)=>n+r[0]*r[1],0)/t.scale,bitrate=Math.max(320000,Math.min(352000,Math.round(t.samples.reduce((n,s)=>n+s.size,0)*8/duration*2.75/1000)*1000));return {codec:'mp4a.40.2',sampleRate:48000,numberOfChannels:2,bitrate}}
export async function normalizeAAC(t:Track,signal?:AbortSignal,writer?:Writer):Promise<Auxiliary>{
 if(t.scale!==44100)throw Error('Only 44.1 kHz auxiliary needs normalization');
 const config=encoderConfig(t);if(!(await bounded(AudioEncoder.isConfigSupported(config))).supported)throw Error('AAC 48 kHz encoding unsupported');
 const spool=sampleSpool(writer??await memoryWriter(64*1024*1024),32),resampler=new StereoResampler();
 let failure:Error|undefined,description:Bytes|undefined,emitted=0,sourceFrames=0,firstTimestamp:number|undefined,packets=0;
 const left=new Float32Array(1024),right=new Float32Array(1024);let fill=0;
 const encoder=new AudioEncoder({output:(chunk,meta)=>{try{
  if(meta.decoderConfig?.description){const raw=meta.decoderConfig.description,next=new Uint8Array(raw instanceof ArrayBuffer?raw:raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength));if(description&&(description.length!==next.length||description.some((v,i)=>v!==next[i])))throw Error('AAC config changed');description=next}
  firstTimestamp??=chunk.timestamp;
  if(Math.abs(chunk.timestamp-firstTimestamp-packets*1024*1e6/48000)>2||chunk.duration!=null&&Math.abs(chunk.duration-1024*1e6/48000)>2)throw Error('Invalid encoded AAC clock');
  const data=new Uint8Array(chunk.byteLength);chunk.copyTo(data);spool.push(data);packets++;
 }catch(e){failure=e as Error}},error:e=>{failure=e}});
 function send(){signal?.throwIfAborted();if(failure)throw failure;const data=new Float32Array(2048);data.set(left);data.set(right,1024);const frame=new AudioData({format:'f32-planar',sampleRate:48000,numberOfFrames:1024,numberOfChannels:2,timestamp:Math.round(emitted*1e6/48000),data});try{encoder.encode(frame)}finally{frame.close()}emitted+=1024;fill=0;left.fill(0);right.fill(0)}
 const emit=(l:number,r:number)=>{left[fill]=l;right[fill]=r;if(++fill===1024)send()};
 try{
  encoder.configure(config);await decodeAudio(t,async f=>{await backpressure(encoder,'encodeQueueSize',signal);await spool.drain();if(failure)throw failure;
   const l=new Float32Array(f.numberOfFrames),r=new Float32Array(f.numberOfFrames);f.copyTo(l,{planeIndex:0,format:'f32-planar'});f.copyTo(r,{planeIndex:1,format:'f32-planar'});sourceFrames+=f.numberOfFrames;resampler.push(l,r,emit);
  },signal);
  await backpressure(encoder,'encodeQueueSize',signal);resampler.finish(emit);if(fill)send();await bounded(encoder.flush());if(failure)throw failure;
  const samples=await spool.finish();if(!description||!samples.length||resampler.frames!==Math.round(sourceFrames*48000/44100)||Math.abs(samples.length*1024-emitted)>1024)throw Error('Invalid AAC normalization output');
  // Auxiliary AAC can have one encoder-delay/padding access unit; original
  // edit list and AAC timeline are never altered. Bound drift independently.
  const sourceTicks=t.timing.reduce((n,r)=>n+r[0]*r[1],0)*48000/44100;
  if(Math.abs(samples.length*1024-sourceTicks)>3*1024)throw Error('Auxiliary AAC duration mismatch');
  samples.forEach((s,i)=>s.offset=t.samples[Math.min(t.samples.length-1,Math.floor(i*44100/48000))].offset);
  return {samples,timing:[[samples.length,1024]],entry:aacEntry(t,description,config.bitrate)};
 }catch(e){await spool.abort();throw e}finally{if(encoder.state!=='closed')encoder.close()}
}
export async function probeAudio(config:any,data:Bytes){
 let frames=0,error:unknown,decoder:AudioDecoder|undefined;
 try{if(!(await bounded(AudioDecoder.isConfigSupported(config),2000)).supported)return false;
  decoder=new AudioDecoder({output:f=>{try{if(f.sampleRate!==config.sampleRate||f.numberOfChannels!==2)throw Error('AAC probe format');frames+=f.numberOfFrames}catch(e){error=e}finally{f.close()}},error:e=>error=e});
  decoder.configure(config);decoder.decode(new EncodedAudioChunk({type:'key',timestamp:0,data}));await bounded(decoder.flush(),2000);return !error&&frames===1024;
 }catch{return false}finally{if(decoder&&decoder.state!=='closed')decoder.close()}
}
export async function probeAudioEncode(t:Track){
 if(typeof AudioEncoder==='undefined')return false;
 const config=encoderConfig(t);let encoder:AudioEncoder|undefined,error:unknown,description:Bytes|undefined,first:Bytes|undefined;
 try{if(!(await bounded(AudioEncoder.isConfigSupported(config),2000)).supported)return false;
  encoder=new AudioEncoder({output:(ch,meta)=>{if(!first){first=new Uint8Array(ch.byteLength);ch.copyTo(first)}if(meta.decoderConfig?.description){const d=meta.decoderConfig.description;description=new Uint8Array(d instanceof ArrayBuffer?d:d.buffer.slice(d.byteOffset,d.byteOffset+d.byteLength))}},error:e=>error=e});
  encoder.configure(config);for(let i=0;i<2;i++){const frame=new AudioData({format:'f32-planar',sampleRate:48000,numberOfFrames:1024,numberOfChannels:2,timestamp:Math.round(i*1024e6/48000),data:new Float32Array(2048)});try{encoder.encode(frame)}finally{frame.close()}}
  await bounded(encoder.flush(),2500);return !error&&!!first&&!!description&&await probeAudio(audioConfig(aacEntry(t,description,config.bitrate),48000),first);
 }catch{return false}finally{if(encoder&&encoder.state!=='closed')encoder.close()}
}
export async function probeVideoInput(t:Track,transform?:'direct'|'planar'){
 const {range,...config}=videoConfig(t);let decoder:VideoDecoder|undefined,error:unknown,frames=0;
 try{if(!(await bounded(VideoDecoder.isConfigSupported(config),2000)).supported)return false;const first=t.samples[0],time=sampleTimes(t)[0];if(!time.key||first.size>32*1024*1024)return false;
  decoder=new VideoDecoder({output:f=>{try{if(transform){const color=sourceColor(t);if(!sameColor(f.colorSpace,color))throw Error('Source color not verified');if(transform==='planar'&&(!['I420','NV12','I420P10'].includes(f.format??'')||(color.depth===10)!==(f.format==='I420P10')))throw Error('Source planar format unsupported')}frames++}catch(e){error=e}finally{f.close()}},error:e=>error=e});decoder.configure(config);decoder.decode(new EncodedVideoChunk({type:'key',timestamp:time.timestamp,duration:time.duration,data:await first.blob.arrayBuffer()}));await bounded(decoder.flush(),3000);return !error&&frames===1;
 }catch{return false}finally{if(decoder&&decoder.state!=='closed')decoder.close()}
}
export async function inspectCapabilities(file:Blob,selection?:{method:string;codecMode:string;target:string}){
 const disabled={original:false,optimized:false,hdr:false,resolutions:[] as string[]};
 try{if(typeof VideoDecoder==='undefined'||typeof AudioDecoder==='undefined')return disabled;
 const {tracks}=await readMovie(file),[v,a]=tracks;
 const pceProbe={codec:'mp4a.40.2',sampleRate:48000,numberOfChannels:2,description:Uint8Array.from([0x11,0x80,0x04,0xc0,0x40,0x00,0x20,0x00])};
 const [video,audio,tail,normalized]=await Promise.all([probeVideoInput(v),probeAudio(audioConfig(a.entry[0],a.scale),new Uint8Array(await a.samples[0].blob.arrayBuffer())),probeAudio(pceProbe,TAIL),a.scale===48000?true:probeAudioEncode(a)]);
 if(!video||!audio||!tail||!normalized)return disabled;
 const {canTransform,targets}=await import('./transform.mjs');
 const began=Date.now(),resolutions:string[]=[];
 if(selection){
  const optimized=selection.method==='jerung'&&selection.codecMode==='optimized'&&(['hvc1','hev1','dvh1','dvhe'].includes(v.entry[0].type)||await canTransform(v,'optimized'));
  const hdr=selection.method==='hdr'&&await canTransform(v,'hdr');
  if(selection.method==='resolution'&&await canTransform(v,'resolution',selection.target))resolutions.push(selection.target);
  return {original:true,optimized,hdr,resolutions};
 }
 const optimized=['hvc1','hev1','dvh1','dvhe'].includes(v.entry[0].type)||await canTransform(v,'optimized');
 const hdr=Date.now()-began<12000&&await canTransform(v,'hdr');
 for(const target of targets){if(Date.now()-began>18000)break;if(await canTransform(v,'resolution',target))resolutions.push(target)}
 return {original:true,optimized,hdr,resolutions};
 }catch{return disabled}
}
