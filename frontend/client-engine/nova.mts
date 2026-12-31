// Browser port of video-engine/src/vague_nova.py (Nova V3.1 only).
// Non-fragmented ISO BMFF; sample payloads are Blob slices, never whole-file buffers.
export type Bytes = Uint8Array;
export type Box = {type:string; data:Bytes};
export type Sample = {offset:number; size:number; desc:number; blob:Blob};
export type Track = {body:Bytes; table:Bytes; chunks:Sample[][]; samples:Sample[]; scale:number; timing:number[][]; entry:Box[]; kind:string};
const MAX_SAMPLES=250_000, MAX_MOOV=16*1024*1024;
export const TAIL=Uint8Array.from([0x21,0x10,0x04,0x60,0x8c,0x1c]);
const PCE=Uint8Array.from('000000000000000100000000000000000002001000000000bb8000000000003965736473000000000380808028000200048080801a40150000000003f49c0003a9c20580808008118004c0400020000680808001020000001462747274000000000003f49c0003a9c2'.match(/../g)!,x=>parseInt(x,16));
const view=(b:Bytes)=>new DataView(b.buffer,b.byteOffset,b.byteLength);
export const u32=(b:Bytes,p=0)=>view(b).getUint32(p);
export const u16=(b:Bytes,p=0)=>view(b).getUint16(p);
const u64=(b:Bytes,p:number)=>{const n=Number(view(b).getBigUint64(p));if(!Number.isSafeInteger(n))throw Error('64-bit offset overflow');return n};
export const U=(n:number)=>{if(!Number.isSafeInteger(n)||n<0||n>0xffffffff)throw Error('MP4 integer overflow');const b=new Uint8Array(4);view(b).setUint32(0,n);return b};
export const concat=(...parts:Bytes[])=>{const b=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let i=0;for(const p of parts){b.set(p,i);i+=p.length}return b};
const ascii=(s:string)=>Uint8Array.from(s,x=>x.charCodeAt(0));
const four=(b:Bytes,p:number)=>String.fromCharCode(...b.subarray(p,p+4));
export function boxes(data:Bytes):Box[]{const out=[];for(let p=0;p<data.length;){if(p+8>data.length)throw Error('Truncated MP4 box');let n=u32(data,p),h=8;if(n===1){n=u64(data,p+8);h=16}if(n<h||p+n>data.length)throw Error('Invalid MP4 box');out.push({type:four(data,p+4),data:data.subarray(p+h,p+n)});p+=n}return out}
export const box=(type:string,data:Bytes)=>concat(U(data.length+8),ascii(type),data);
export const pack=(items:Box[])=>concat(...items.map(x=>box(x.type,x.data)));
export function get(data:Bytes,type:string):Bytes{const matches=boxes(data).filter(b=>b.type===type);if(matches.length!==1)throw Error('Expected one '+type);return matches[0].data}
const replace=(data:Bytes,type:string,v:Bytes)=>{get(data,type);return pack(boxes(data).map(b=>b.type===type?{type,data:v}:b))};
const set=(data:Bytes,type:string,v:Bytes)=>boxes(data).some(b=>b.type===type)?replace(data,type,v):concat(data,box(type,v));
const omit=(data:Bytes,...types:string[])=>pack(boxes(data).filter(b=>!types.includes(b.type)));
export function rows(b:Bytes,width:number,wide=false):number[][]{const n=u32(b,4),step=wide?8:width*4;if(n>MAX_SAMPLES||b.length!==8+n*step)throw Error('Invalid sample table');return Array.from({length:n},(_,i)=>wide?[u64(b,8+i*step)]:Array.from({length:width},(_,j)=>u32(b,8+i*step+j*4)))}
export function full(values:number[][]):Bytes{const b=new Uint8Array(8+values.reduce((n,r)=>n+r.length*4,0));view(b).setUint32(4,values.length);let p=8;for(const row of values)for(const v of row){b.set(U(v),p);p+=4}return b}
function durations(h:Bytes,track=false){if(h[0]>1)throw Error('Unsupported clock');const at=track?(h[0]?28:20):(h[0]?24:16);return {at,value:h[0]?u64(h,at):u32(h,at)}}
function duration(h:Bytes,n:number,track=false){const out=h.slice(),{at}=durations(h,track);if(h[0])view(out).setBigUint64(at,BigInt(n));else out.set(U(n),at);return out}
const clock=(h:Bytes)=>u32(h,h[0]?20:12);
export const tableOf=(t:Bytes)=>get(get(get(t,'mdia'),'minf'),'stbl');
export function withTable(t:Bytes,st:Bytes){const m=get(t,'mdia'),mi=get(m,'minf');return replace(t,'mdia',replace(m,'minf',replace(mi,'stbl',st)))}
export function trackOf(body:Bytes,file:Blob,mdats:number[][],allowShared=false):Track{
 if(boxes(body).some(b=>b.type==='tref'))throw Error('Referenced tracks unsupported');
 const md=get(body,'mdia'),table=tableOf(body),kind=four(get(md,'hdlr'),8),scale=clock(get(md,'mdhd'));
 if(!scale)throw Error('Invalid clock');
 const sz=get(table,'stsz'),fixed=u32(sz,4),n=u32(sz,8);if(!n||n>MAX_SAMPLES||sz.length!==(fixed?12:12+4*n))throw Error('Unsupported sample count');
 const t=boxes(table),offsets=t.filter(b=>['stco','co64'].includes(b.type));if(offsets.length!==1)throw Error('Invalid chunk offsets');
 const os=rows(offsets[0].data,1,offsets[0].type==='co64'),rules=rows(get(table,'stsc'),3),timing=rows(get(table,'stts'),2);
 if(!rules.length||rules[0][0]!==1||rules.some((r,i)=>!r[1]||r[0]>os.length||(i&&r[0]<=rules[i-1][0])||r[2]<1||r[2]>(allowShared?2:1)))throw Error('Unsupported chunk rules');
 if(timing.reduce((sum,r)=>sum+r[0],0)!==n||timing.some(r=>!r[0]||!r[1]))throw Error('Invalid timing');
 const samples:Sample[]=[],chunks:Sample[][]=[];let ri=0,j=0;
 for(let i=0;i<os.length;i++){while(ri+1<rules.length&&rules[ri+1][0]<=i+1)ri++;let p=os[i][0];const chunk=[];
   for(let k=0;k<rules[ri][1];k++){if(j>=n)throw Error('Too many samples');const size=fixed||u32(sz,12+j++*4);if(fixed)j++;if(!size||!mdats.some(([a,b])=>p>=a&&p+size<=b))throw Error('Sample outside mdat');const s={offset:p,size,desc:rules[ri][2],blob:file.slice(p,p+size)};chunk.push(s);samples.push(s);p+=size}
   chunks.push(chunk);
 }
 if(j!==n)throw Error('Unmapped samples');
 const sd=get(table,'stsd'),entry=boxes(sd.subarray(8));if(entry.length!==u32(sd,4)||entry.length!==(allowShared?2:1))throw Error('Unsupported description');
 return {body,table,chunks,samples,scale,timing,entry,kind};
}
export async function readMovie(file:Blob,output=false){
 let movie:Bytes|undefined,ft:Bytes|undefined;const mdats:number[][]=[];
 for(let p=0,i=0;p<file.size;p+=0){if(++i>4096)throw Error('Too many boxes');const b=new Uint8Array(await file.slice(p,p+16).arrayBuffer());if(b.length<8)throw Error('Truncated file');let n=u32(b),h=8;if(n===1){n=u64(b,8);h=16}else if(n===0)n=file.size-p;if(n<h||p+n>file.size)throw Error('Invalid box length');const t=four(b,4);
  if(t==='moof')throw Error('Fragmented MP4 unsupported');
  if(t==='mdat')mdats.push([p+h,p+n]);
  if(t==='moov'||t==='ftyp'){if(n-h>MAX_MOOV)throw Error('Metadata budget exceeded');const value=new Uint8Array(await file.slice(p+h,p+n).arrayBuffer());if(t==='moov'){if(movie)throw Error('Duplicate moov');movie=value}else{if(ft)throw Error('Duplicate ftyp');ft=value}}
  p+=n;
 }
 if(!movie||!ft||!mdats.length)throw Error('Missing MP4 metadata');
 const children=boxes(movie),tracks=children.filter(b=>b.type==='trak').map((b,i)=>trackOf(b.data,file,mdats,output&&i===2));
 if(tracks.length!==(output?4:2)||tracks[0].kind!=='vide'||tracks.slice(1).some(t=>t.kind!=='soun'))throw Error('Requires video then stereo AAC');
 if(!['avc1','avc3','hvc1','hev1','dvh1','dvhe'].includes(tracks[0].entry[0].type))throw Error('Unsupported video codec');
 const a=tracks[1];if(a.entry[0].type!=='mp4a'||u16(a.entry[0].data,16)!==2||![44100,48000].includes(a.scale))throw Error('Requires stereo AAC 44.1/48 kHz');
 return {ft,movie,children,tracks};
}
function setOffsets(t:Bytes,offsets:number[],counts:number[],id:number,split=0){
 let st=tableOf(t);const rules:number[][]=[];counts.forEach((n,i)=>{const d=split&&i+1>=split?2:1;if(!rules.length||rules.at(-1)![1]!==n||rules.at(-1)![2]!==d)rules.push([i+1,n,d])});
 st=set(omit(st,'co64'),'stco',full(offsets.map(x=>[x])));st=replace(st,'stsc',full(rules));
 if(split){const d=get(st,'stsd');st=replace(st,'stsd',concat(d.subarray(0,4),U(2),d.subarray(8),box('mp4a',PCE)))}
 t=withTable(t,st);const h=get(t,'tkhd').slice();h[3]|=3;h.set(U(id),h[0]?20:12);return replace(t,'tkhd',h);
}
function withSamples(t:Bytes,samples:Sample[],timing:number[][],scale:number,entry?:Box){
 let st=tableOf(t);const sizes=new Uint8Array(12+4*samples.length);view(sizes).setUint32(8,samples.length);samples.forEach((s,i)=>view(sizes).setUint32(12+4*i,s.size));st=replace(replace(st,'stsz',sizes),'stts',full(timing));
 st=omit(st,'sbgp','sgpd','ctts','stss','sdtp','subs');
 if(entry)st=replace(st,'stsd',concat(U(0),U(1),box(entry.type,entry.data)));
 t=withTable(t,st);const md=get(t,'mdia'),h=get(md,'mdhd').slice();h.set(U(scale),h[0]?20:12);
 return replace(t,'mdia',replace(md,'mdhd',duration(h,timing.reduce((n,r)=>n+r[0]*r[1],0))));
}
export type Auxiliary={samples:Sample[]; timing:number[][]; entry:Box};
export type Writer={write:(b:Blob|Bytes)=>Promise<unknown>;finish:()=>Promise<Blob>;abort:()=>Promise<unknown>};
export async function memoryWriter(limit=128*1024*1024):Promise<Writer>{let parts:(Blob|Bytes)[]=[],size=0;return {async write(b){size+=b instanceof Blob?b.size:b.length;if(size>limit)throw Error('OPFS required for large output');parts.push(b)},async finish(){const result=new Blob(parts,{type:'video/mp4'});parts=[];return result},async abort(){parts=[]}}}
export async function buildNova(file:Blob,writer:Writer,{auxiliary,signal,onProgress=()=>{}}:{auxiliary?:Auxiliary;signal?:AbortSignal;onProgress?:(n:number)=>void}={}){
 try{
 const m=await readMovie(file),[v,a]=m.tracks;const original=a.samples;
 if(a.scale===44100&&!auxiliary)throw Error('44.1 kHz auxiliary normalization required');
 if(a.scale===48000&&auxiliary)throw Error('Unexpected auxiliary encoding');
 if(auxiliary&&(auxiliary.entry.type!=='mp4a'||auxiliary.timing.reduce((n,r)=>n+r[0],0)!==auxiliary.samples.length||auxiliary.timing.some(r=>!Number.isInteger(r[0])||r[0]<=0||!Number.isInteger(r[1])||r[1]<=0)||Math.abs(auxiliary.timing.reduce((n,r)=>n+r[0]*r[1],0)-a.timing.reduce((n,r)=>n+r[0]*r[1],0)*48000/44100)>3072))throw Error('Invalid auxiliary AAC timing');
 const shared=(auxiliary?.samples??original).slice();
 for(let i=0;i<17;i++)shared.push({offset:file.size+i,size:TAIL.length,blob:new Blob([TAIL]),desc:1});
 if(shared.length>MAX_SAMPLES)throw Error('Sample limit exceeded');
 const timing=(auxiliary?.timing??a.timing).map(r=>r.slice());if(timing.at(-1)![1]===1024)timing.at(-1)![0]+=17;else timing.push([17,1024]);
 const h=get(m.movie,'mvhd'),total=timing.reduce((n,r)=>n+r[0]*r[1],0),movieDuration=Math.round(total*clock(h)/48000);
 let added=withSamples(a.body,shared,timing,48000,auxiliary?.entry);
 added=set(added,'edts',box('elst',concat(U(0),U(1),U(movieDuration),U(0),U(65536))));
 added=replace(added,'tkhd',duration(get(added,'tkhd'),movieDuration,true));
 const order=[...v.chunks.map((c,i)=>({anchor:c[0].offset,track:0,i,c})),...shared.map((s,i)=>({anchor:s.offset,track:2,i,c:[s]})),...original.map((s,i)=>({anchor:s.offset,track:3,i,c:[s]}))].sort((x,y)=>x.anchor-y.anchor||x.track-y.track||x.i-y.i);
 const offsets=[new Array(v.chunks.length),[0],new Array(shared.length)];let bytes=0;
 for(const row of order){if(row.track!==3)offsets[row.track][row.i]=bytes;for(const s of row.c)bytes+=s.size}
 offsets[1][0]=bytes;for(const s of original)bytes+=s.size;
 const split=shared.length-7,counts=[v.chunks.map(c=>c.length),[original.length],shared.map(()=>1)];
 const make=(delta:number)=>{const o=offsets.map(t=>t.map(x=>x+delta));const header=duration(h,Math.max(durations(h).value,movieDuration));header.set(U(5),header.length-4);return pack([{type:'mvhd',data:header},...[[v.body,0,1,0],[a.body,1,4,0],[added,2,2,split],[added,2,3,0]].map(([b,i,id,s])=>({type:'trak',data:setOffsets(b as Bytes,o[i as number],counts[i as number],id as number,s as number)})),...m.children.filter(b=>!['mvhd','trak'].includes(b.type))])};
 const prefix=box('ftyp',m.ft),free=box('free',new Uint8Array()),moov=make(prefix.length+make(0).length+8+free.length+8);
 await writer.write(concat(prefix,box('moov',moov),free,U(bytes+8),ascii('mdat')));
 let done=0;for(const {c} of order.concat([{anchor:0,track:1,i:0,c:original}])){signal?.throwIfAborted();for(const s of c){await writer.write(s.blob);done+=s.size}if(order.length&&done%1000000<65536)onProgress(Math.min(85,Math.floor(done/bytes*85)))}
 const out=await writer.finish();await validateNova(file,out,auxiliary,signal);onProgress(90);return out;
 }catch(e){await writer.abort();throw e}
}
const equal=(a:Bytes,b:Bytes)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
async function equalSamples(expected:Sample[],actual:Sample[],signal?:AbortSignal){if(expected.length!==actual.length)throw Error('Sample count changed');for(let i=0;i<expected.length;i++){signal?.throwIfAborted();const a=expected[i],b=actual[i];if(a.size!==b.size)throw Error('Sample size changed');for(let p=0;p<a.size;p+=1024*1024)if(!equal(new Uint8Array(await a.blob.slice(p,p+1024*1024).arrayBuffer()),new Uint8Array(await b.blob.slice(p,p+1024*1024).arrayBuffer())))throw Error('Packet integrity mismatch')}}
export async function validateNova(source:Blob,output:Blob,auxiliary?:Auxiliary,signal?:AbortSignal){
 const before=await readMovie(source),after=await readMovie(output,true);const [v,a]=before.tracks,[ov,oa,s1,s2]=after.tracks;
 for(const [x,y] of [[v,ov],[a,oa]]){const header=get(x.body,'tkhd').slice(),other=get(y.body,'tkhd').slice();header[3]|=3;header.set(other.subarray(other[0]?20:12,other[0]?24:16),header[0]?20:12);if(!equal(header,other)||!equal(omit(x.body,'tkhd','mdia'),omit(y.body,'tkhd','mdia'))||!equal(omit(get(x.body,'mdia'),'minf'),omit(get(y.body,'mdia'),'minf')))throw Error('Original track metadata changed');if(!equal(omit(x.table,'stco','co64','stsc'),omit(y.table,'stco','co64','stsc')))throw Error('Original timing/configuration changed');await equalSamples(x.samples,y.samples,signal)}
 if(s1.scale!==48000||s2.scale!==48000||!equal(omit(s1.table,'stsd','stsc'),omit(s2.table,'stsd','stsc'))||!equal(s1.entry[0].data,s2.entry[0].data)||s2.samples.some(s=>s.desc!==1)||s1.samples.some((s,i)=>s.offset!==s2.samples[i].offset)||s1.samples.length!==(auxiliary?.samples??a.samples).length+17)throw Error('Invalid shared audio');
 const expectedTiming=(auxiliary?.timing??a.timing).map(r=>r.slice());if(expectedTiming.at(-1)![1]===1024)expectedTiming.at(-1)![0]+=17;else expectedTiming.push([17,1024]);
 if(JSON.stringify(s1.timing)!==JSON.stringify(expectedTiming)||JSON.stringify(s2.timing)!==JSON.stringify(expectedTiming))throw Error('Shared audio timing mismatch');
 if(!equal(s1.entry[1].data,PCE)||s1.samples.some((s,i)=>s.desc!==(i>=s1.samples.length-8?2:1)))throw Error('Description switch mismatch');
 await equalSamples(auxiliary?.samples??a.samples,s1.samples.slice(0,-17),signal);
 for(const s of s1.samples.slice(-17))if(!equal(new Uint8Array(await s.blob.arrayBuffer()),TAIL))throw Error('AAC silence tail mismatch');
 return after;
}
// Build an intermediate two-track file after an explicitly requested single
// video encode. Audio track, edits, source movie clock and original AAC stay intact.
export async function muxTransform(file:Blob,writer:Writer,encoded:{samples:Sample[];entry:Box;timing:number[][];composition:number[][];sync:number[];width:number;height:number},signal?:AbortSignal){
 try{
 const m=await readMovie(file),[v,a]=m.tracks;
 let t=withSamples(v.body,encoded.samples,encoded.timing,v.scale,encoded.entry),st=tableOf(t);
 const c=full(encoded.composition.map(([n,d])=>[n,d>>>0]));c[0]=1;st=set(st,'ctts',c);st=set(st,'stss',full(encoded.sync.map(n=>[n])));t=withTable(t,st);
 const th=get(t,'tkhd').slice();th.set(U(encoded.width*65536),th.length-8);th.set(U(encoded.height*65536),th.length-4);t=replace(t,'tkhd',th);
 const vOffsets:number[]=[],aOffsets:number[]=[];let bytes=0;for(const s of encoded.samples){vOffsets.push(bytes);bytes+=s.size}aOffsets.push(bytes);for(const s of a.samples)bytes+=s.size;
 const make=(delta:number)=>pack(m.children.map(b=>b.type==='trak'?{type:'trak',data:four(get(get(b.data,'mdia'),'hdlr'),8)==='vide'?setOffsets(t,vOffsets.map(x=>x+delta),vOffsets.map(()=>1),1):setOffsets(a.body,aOffsets.map(x=>x+delta),[a.samples.length],2)}:b));
 const prefix=box('ftyp',m.ft),moov=make(prefix.length+make(0).length+16);await writer.write(concat(prefix,box('moov',moov),U(bytes+8),ascii('mdat')));
 for(const s of [...encoded.samples,...a.samples]){signal?.throwIfAborted();await writer.write(s.blob)}
 const result=await writer.finish();const parsed=await readMovie(result);await equalSamples(a.samples,parsed.tracks[1].samples,signal);
 if(!equal(omit(a.table,'stco','co64','stsc'),omit(parsed.tracks[1].table,'stco','co64','stsc')))throw Error('Transformed file audio changed');
 return result;
 }catch(e){await writer.abort();throw e}
}
