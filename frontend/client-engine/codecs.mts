import {boxes,get,box,concat,U,u16,u32,rows,readMovie,TAIL,type Track,type Sample,type Auxiliary,type Bytes} from './nova.mjs';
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
type Timed={timestamp:number;duration:number;key:boolean};
export function sampleTimes(t:Track):Timed[]{
 const result:Timed[]=[],ctts=boxes(t.table).find(b=>b.type==='ctts'),stss=boxes(t.table).find(b=>b.type==='stss');
 const sync=stss?new Set(rows(stss.data,1).map(r=>r[0])):null;
 const composition=ctts?rows(ctts.data,2):[[t.samples.length,0]];
 if(composition.reduce((n,r)=>n+r[0],0)!==t.samples.length)throw Error('Invalid composition timing');
 let dts=0,ci=0,left=composition[0][0],i=0;for(const [n,d] of t.timing)for(let j=0;j<n;j++){
  if(left===0){ci++;left=composition[ci][0]}left--;let c=composition[ci][1];if(ctts?.data[0]===1)c=c|0;
  const timestamp=Math.round((dts+c)*1e6/t.scale),duration=Math.round((dts+d)*1e6/t.scale)-Math.round(dts*1e6/t.scale);
  result.push({timestamp,duration,key:!sync||sync.has(++i)});dts+=d;
 }return result;
}
const pause=()=>new Promise(r=>setTimeout(r,4));
async function backpressure(codec:any,property:string,signal?:AbortSignal){const end=Date.now()+30000;while(codec[property]>4){signal?.throwIfAborted();if(Date.now()>end||codec.state==='closed')throw Error('Codec stalled');await pause()}}
async function bounded<T>(p:Promise<T>,ms=30000):Promise<T>{let timer:any;try{return await Promise.race([p,new Promise<T>((_,reject)=>timer=setTimeout(()=>reject(Error('Codec timeout')),ms))])}finally{clearTimeout(timer)}}
export async function decodeVideo(t:Track,consume:(f:VideoFrame)=>void,signal?:AbortSignal){
 const {range,...config}=videoConfig(t);if(!(await bounded(VideoDecoder.isConfigSupported(config))).supported)throw Error('Video decode unsupported');
 let failure:Error|undefined;let count=0;const times=sampleTimes(t);
 const decoder=new VideoDecoder({output:f=>{try{consume(f);count++}catch(e){failure=e as Error}finally{f.close()}},error:e=>{failure=e}});
 try{decoder.configure(config);for(let i=0;i<t.samples.length;i++){signal?.throwIfAborted();if(failure)throw failure;await backpressure(decoder,'decodeQueueSize',signal);const s=t.samples[i],z=times[i];if(s.size>32*1024*1024)throw Error('Video sample budget exceeded');decoder.decode(new EncodedVideoChunk({type:z.key?'key':'delta',timestamp:z.timestamp,duration:z.duration,data:await s.blob.arrayBuffer()}))}await bounded(decoder.flush());if(failure)throw failure;if(count!==t.samples.length)throw Error('Decoded frame count mismatch')}finally{if(decoder.state!=='closed')decoder.close()}
}
export async function decodeAudio(t:Track,consume:(f:AudioData)=>void,signal?:AbortSignal){
 let failure:Error|undefined,frames=0,desc=0;const times=sampleTimes(t);const decoder=new AudioDecoder({output:f=>{try{if(f.sampleRate!==t.scale||f.numberOfChannels!==2)throw Error('Decoded audio configuration mismatch');consume(f);frames+=f.numberOfFrames}catch(e){failure=e as Error}finally{f.close()}},error:e=>{failure=e}});
 try{for(let i=0;i<t.samples.length;i++){signal?.throwIfAborted();if(failure)throw failure;const s=t.samples[i];if(s.desc!==desc){if(desc)await bounded(decoder.flush());const config=audioConfig(t.entry[s.desc-1],t.scale);if(!(await bounded(AudioDecoder.isConfigSupported(config))).supported)throw Error('AAC description unsupported');decoder.configure(config);desc=s.desc}await backpressure(decoder,'decodeQueueSize',signal);decoder.decode(new EncodedAudioChunk({type:'key',timestamp:times[i].timestamp,duration:times[i].duration,data:await s.blob.arrayBuffer()}))}await bounded(decoder.flush());if(failure)throw failure;if(frames!==t.samples.length*1024)throw Error('Decoded AAC sample count mismatch')}finally{if(decoder.state!=='closed')decoder.close()}
}
export async function validateDecode(output:Blob,signal?:AbortSignal){const {tracks}=await readMovie(output,true);await decodeVideo(tracks[0],()=>{},signal);await decodeAudio(tracks[1],()=>{},signal);await decodeAudio(tracks[2],()=>{},signal);await decodeAudio(tracks[3],()=>{},signal);}
export async function normalizeAAC(t:Track,signal?:AbortSignal):Promise<Auxiliary>{
 const duration=t.timing.reduce((n,r)=>n+r[0]*r[1],0)/t.scale,bitrate=Math.max(320000,Math.min(352000,Math.round(t.samples.reduce((n,s)=>n+s.size,0)*8/duration*2.75/1000)*1000));
 const config={codec:'mp4a.40.2',sampleRate:48000,numberOfChannels:2,bitrate};
 if(!(await bounded(AudioEncoder.isConfigSupported(config))).supported)throw Error('AAC 48 kHz encoding unsupported');
 let failure:Error|undefined,description:Bytes|undefined,encodedBytes=0,emitted=0,sourceFrames=0,position=0;
 const samples:Sample[]=[],left=new Float32Array(1024),right=new Float32Array(1024);let fill=0,prevL=0,prevR=0;
 const encoder=new AudioEncoder({output:(chunk,meta)=>{try{const data=new Uint8Array(chunk.byteLength);chunk.copyTo(data);encodedBytes+=data.length;if(encodedBytes>64*1024*1024)throw Error('Auxiliary audio RAM budget exceeded');if(meta.decoderConfig?.description){const raw=meta.decoderConfig.description;description=new Uint8Array(raw instanceof ArrayBuffer?raw:raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength))}samples.push({size:data.length,offset:0,desc:1,blob:new Blob([data])})}catch(e){failure=e as Error}},error:e=>{failure=e}});
 function send(){signal?.throwIfAborted();if(failure)throw failure;if(encoder.encodeQueueSize>32)throw Error('Audio encoder backpressure budget exceeded');const data=new Float32Array(2048);data.set(left);data.set(right,1024);const frame=new AudioData({format:'f32-planar',sampleRate:48000,numberOfFrames:1024,numberOfChannels:2,timestamp:Math.round(emitted*1e6/48000),data});try{encoder.encode(frame)}finally{frame.close()}emitted+=1024;fill=0;left.fill(0);right.fill(0)}
 try{encoder.configure(config);await decodeAudio(t,f=>{const l=new Float32Array(f.numberOfFrames),r=new Float32Array(f.numberOfFrames);f.copyTo(l,{planeIndex:0,format:'f32-planar'});f.copyTo(r,{planeIndex:1,format:'f32-planar'});
  for(let i=0;i<l.length;i++,sourceFrames++){if(sourceFrames===0){prevL=l[i];prevR=r[i]}while(position<=sourceFrames){const frac=Math.max(0,position-(sourceFrames-1));left[fill]=prevL+(l[i]-prevL)*frac;right[fill]=prevR+(r[i]-prevR)*frac;if(++fill===1024)send();position+=44100/48000}prevL=l[i];prevR=r[i]}
 },signal);if(fill)send();await bounded(encoder.flush());if(failure)throw failure;
 if(!description||description[0]!==0x11||(description[1]&0xf8)!==0x90||!samples.length||Math.abs(samples.length*1024-emitted)>1024)throw Error('Invalid AAC encoder output');
 // Rebuild a single LC sample description using the actual encoder ASC.
 const desc=(tag:number,b:Bytes)=>{if(b.length>127)throw Error('AAC descriptor too long');return concat(Uint8Array.of(tag,b.length),b)};
 const dc=desc(4,concat(Uint8Array.of(0x40,0x15,0,0,0),U(bitrate),U(bitrate),desc(5,description)));
 const es=box('esds',concat(U(0),desc(3,concat(Uint8Array.of(0,2,0),dc,desc(6,Uint8Array.of(2))))));
 const head=t.entry[0].data.slice(0,28);new DataView(head.buffer).setUint32(24,48000*65536);
 samples.forEach((s,i)=>s.offset=t.samples[Math.min(t.samples.length-1,Math.floor(i*44100/48000))].offset);
 return {samples,timing:[[samples.length,1024]],entry:{type:'mp4a',data:concat(head,es)}};
 }finally{if(encoder.state!=='closed')encoder.close()}
}
export async function inspectCapabilities(file:Blob){
 const disabled={original:false,optimized:false,hdr:false,resolutions:[] as string[]};
 try{if(typeof Worker==='undefined'||typeof VideoDecoder==='undefined'||typeof AudioDecoder==='undefined')return disabled;
 const {tracks}=await readMovie(file),[v,a]=tracks,{range,...config}=videoConfig(v);
 const [{supported:video},{supported:audio}]=await Promise.all([bounded(VideoDecoder.isConfigSupported(config)),bounded(AudioDecoder.isConfigSupported(audioConfig(a.entry[0],a.scale)))]);
 // PCE description used in the reference tail must be accepted by the decoder.
 const pceProbe={codec:'mp4a.40.2',sampleRate:48000,numberOfChannels:2,description:Uint8Array.from([0x11,0x80,0x04,0xc0,0x40,0x00,0x20,0x00])};
 const tail=(await bounded(AudioDecoder.isConfigSupported(pceProbe))).supported;
 const normalized=a.scale===48000||(typeof AudioEncoder!=='undefined'&&(await bounded(AudioEncoder.isConfigSupported({codec:'mp4a.40.2',sampleRate:48000,numberOfChannels:2,bitrate:320000}))).supported);
 const original=!!(video&&audio&&tail&&normalized);
 // Existing HEVC needs no encoding; transforms are not advertised until the
 // end-to-end implementation passes quality and metadata gates.
 const {canTransform,targets}=await import('./transform.mjs');
 const optimized=original&&(['hvc1','hev1','dvh1','dvhe'].includes(v.entry[0].type)||await canTransform(v));
 const resolutions:string[]=[];if(original)for(const target of targets)if(await canTransform(v,target))resolutions.push(target);
 return {...disabled,original,optimized,resolutions};
 }catch{return disabled}
}
