// Conservatively inspect NAL units before each submitted decode. Reject
// registered user-data SEI (includes HDR10+), Dolby RPU and changing mastering
// metadata. Constant HDR10 mastering/CLL SEI can be carried into new keyframes.
import {concat,U,type Bytes} from './nova.mjs';
const same=(a:Bytes,b:Bytes)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
export type StaticHDR=Map<number,Bytes>;
export function inspectNAL(nal:Bytes,hevc:boolean,staticHDR:StaticHDR){
 if(nal.length<(hevc?2:1))throw Error('Truncated NAL');
 const type=hevc?(nal[0]>>1)&63:nal[0]&31;
 if(hevc&&[62,63].includes(type))throw Error('Unsupported Dolby/enhancement NAL');
 if(!(hevc?[39,40].includes(type):type===6))return;
 const rbsp=[];let zeros=0;for(const v of nal.subarray(hevc?2:1)){if(zeros>=2&&v===3){zeros=0;continue}rbsp.push(v);zeros=v===0?zeros+1:0}
 for(let p=0;p<rbsp.length;){
  if(rbsp[p]===128&&rbsp.slice(p+1).every(v=>v===0))break;
  let payload=0,size=0;while(rbsp[p]===255){payload+=255;p++}if(p>=rbsp.length)throw Error('Bad SEI');payload+=rbsp[p++];
  while(rbsp[p]===255){size+=255;p++}if(p>=rbsp.length)throw Error('Bad SEI');size+=rbsp[p++];
  if(p+size>rbsp.length)throw Error('Bad SEI length');
  if(payload===4)throw Error('Registered SEI/dynamic metadata cannot be safely transformed');
  if([137,144].includes(payload)){const data=Uint8Array.from(rbsp.slice(p,p+size));if(size!==(payload===137?24:4))throw Error('Invalid HDR static SEI');const old=staticHDR.get(payload);if(old&&!same(old,data))throw Error('Changing HDR static metadata unsupported');staticHDR.set(payload,data)}
  p+=size;
 }
}
export function inspectPacket(data:Bytes,lengthSize:number,hevc:boolean,metadata:StaticHDR){
 if(![1,2,4].includes(lengthSize))throw Error('Unsupported NAL length size');
 for(let p=0;p<data.length;){if(p+lengthSize>data.length)throw Error('Bad NAL length');let n=0;for(let i=0;i<lengthSize;i++)n=n*256+data[p++];if(!n||p+n>data.length)throw Error('Bad NAL boundary');inspectNAL(data.subarray(p,p+n),hevc,metadata);p+=n}
}
export function inspectHVCC(data:Bytes,metadata:StaticHDR){if(data.length<23)throw Error('Invalid hvcC');let p=23;for(let i=0;i<data[22];i++){if(p+3>data.length)throw Error('Bad hvcC array');p++;const n=data[p++]*256+data[p++];for(let j=0;j<n;j++){if(p+2>data.length)throw Error('Bad hvcC NAL');const len=data[p++]*256+data[p++];if(p+len>data.length)throw Error('Bad hvcC NAL size');inspectNAL(data.subarray(p,p+len),true,metadata);p+=len}}if(p!==data.length)throw Error('Invalid hvcC size')}
export function staticSEI(metadata:StaticHDR,lengthSize:number):Bytes{
 if(!metadata.size)return new Uint8Array();
 if(lengthSize!==4)throw Error('Unsupported encoded NAL length size');
 const rbsp=[];for(const [type,data] of [...metadata].sort((a,b)=>a[0]-b[0]))rbsp.push(type,data.length,...data);rbsp.push(128);
 const escaped=[];let zeros=0;for(const x of rbsp){if(zeros>=2&&x<=3){escaped.push(3);zeros=0}escaped.push(x);zeros=x===0?zeros+1:0}
 const nal=Uint8Array.of(78,1,...escaped);return concat(U(nal.length),nal)
}
export function compareStatic(a:StaticHDR,b:StaticHDR){for(const [t,v] of b){const original=a.get(t);if(!original||!same(original,v))throw Error('Encoder changed HDR mastering metadata')}}
