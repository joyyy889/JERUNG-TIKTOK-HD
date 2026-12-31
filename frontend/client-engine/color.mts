// Planar color processing, no canvas/RGB implicit tone mapping. All transforms
// operate on one bounded frame. BT.709 SDR white=203 nits; HLG reference display
// peak=1000 nits. PQ sources retain their encoded luminance for resize.
import {boxes,u16,box,concat,type Track,type Bytes} from './nova.mjs';
export type Color={primaries:'bt709'|'bt2020';transfer:'bt709'|'pq'|'hlg';matrix:'bt709'|'bt2020-ncl';fullRange:boolean;depth:8|10};
export const PQ:Color={primaries:'bt2020',transfer:'pq',matrix:'bt2020-ncl',fullRange:false,depth:10};
export function sourceColor(t:Track):Color{
 const children=boxes(t.entry[0].data.subarray(78)),c=children.find(b=>b.type==='colr')?.data;
 if(['dvh1','dvhe'].includes(t.entry[0].type)||children.some(b=>['dvcC','dvvC','dvwC'].includes(b.type)))throw Error('Dolby Vision transform unsupported');
 if(!c||c.length!==11||String.fromCharCode(...c.subarray(0,4))!=='nclx')throw Error('Explicit color signaling required');
 const p=u16(c,4),tr=u16(c,6),m=u16(c,8),fullRange=!!(c[10]&128);
 const avc=['avc1','avc3'].includes(t.entry[0].type),config=children.find(b=>b.type===(avc?'avcC':'hvcC'))?.data;
 if(!config)throw Error('Missing codec config');
 if(avc&&![66,77,88,100].includes(config[1]))throw Error('Unsupported AVC profile');
 const depth=avc?8:8+(config[17]&7);
 if(p===1&&tr===1&&m===1&&depth===8)return {primaries:'bt709',transfer:'bt709',matrix:'bt709',fullRange,depth:8};
 if(p===9&&[16,18].includes(tr)&&m===9&&depth===10)return {primaries:'bt2020',transfer:tr===16?'pq':'hlg',matrix:'bt2020-ncl',fullRange,depth:10};
 throw Error('Unsupported color profile');
}
export function colorBox(c:Color){return box('colr',Uint8Array.of(110,99,108,120,0,c.primaries==='bt709'?1:9,0,c.transfer==='bt709'?1:c.transfer==='pq'?16:18,0,c.matrix==='bt709'?1:9,c.fullRange?128:0))}
export const webColor=(c:Color)=>({primaries:c.primaries,transfer:c.transfer,matrix:c.matrix,fullRange:c.fullRange});
export function sameColor(actual:any,c:Color){return actual.primaries===c.primaries&&actual.transfer===c.transfer&&actual.matrix===c.matrix&&actual.fullRange===c.fullRange}
const clamp=(x:number,lo=0,hi=1)=>Math.min(hi,Math.max(lo,x));
const inverse709=(v:number)=>v<.081?v/4.5:Math.pow((v+.099)/1.099,1/.45);
const inverseHLG=(v:number)=>v<=.5?v*v/3:(Math.exp((v-.55991073)/.17883277)+.28466892)/12;
export function pqEncode(nits:number){const x=Math.pow(clamp(nits/10000),2610/16384);return Math.pow((3424/4096+2413/128*x)/(1+2392/128*x),2523/32)}
const N=8192;
const SDR_LUT=Float64Array.from({length:N+1},(_,i)=>inverse709(i/N));
const HLG_LUT=Float64Array.from({length:N+1},(_,i)=>inverseHLG(i/N));
const PQ_LUT=Float64Array.from({length:N+1},(_,i)=>pqEncode(i/N*1000));
const lut=(a:Float64Array,v:number)=>a[Math.round(clamp(v)*N)];
// Nonlinear Y'CbCr -> RGB -> scene-linear -> BT.2020 display-linear -> PQ
// -> BT.2020 nonconstant-luminance Y'CbCr. Output limited-range 10-bit.
export function hdrPixel(y:number,cb:number,cr:number,c:Color):[number,number,number]{
 const kr=c.primaries==='bt709'?.2126:.2627,kb=c.primaries==='bt709'?.0722:.0593,kg=1-kr-kb;
 let r=clamp(y+2*(1-kr)*cr),b=clamp(y+2*(1-kb)*cb),g=clamp((y-kr*r-kb*b)/kg);
 if(c.transfer==='bt709'){
  r=lut(SDR_LUT,r);g=lut(SDR_LUT,g);b=lut(SDR_LUT,b);
  const R=.627404*r+.329283*g+.043313*b,G=.069097*r+.919540*g+.011362*b,B=.016391*r+.088013*g+.895595*b;
  r=lut(PQ_LUT,R*.203);g=lut(PQ_LUT,G*.203);b=lut(PQ_LUT,B*.203);
 }else if(c.transfer==='hlg'){
  r=lut(HLG_LUT,r);g=lut(HLG_LUT,g);b=lut(HLG_LUT,b);const gain=Math.pow(Math.max(0,.2627*r+.678*g+.0593*b),.2);
  r=lut(PQ_LUT,r*gain);g=lut(PQ_LUT,g*gain);b=lut(PQ_LUT,b*gain);
 }else throw Error('PQ already HDR; preserve rather than retag');
 const Y=.2627*r+.678*g+.0593*b;
 return [clamp(Y),clamp((b-Y)/1.8814,-.5,.5),clamp((r-Y)/1.4746,-.5,.5)];
}
type Plane={data:Uint8Array|Uint16Array;stride:number;offset:number;width:number;height:number;step:number};
const value=(p:Plane,x:number,y:number)=>p.data[p.offset+y*p.stride+x*p.step];
function readScaled(p:Plane,x:number,y:number,w:number,h:number){
 if(p.width===w&&p.height===h)return value(p,x,y);
 const sx=clamp((x+.5)*p.width/w-.5,0,p.width-1),sy=clamp((y+.5)*p.height/h-.5,0,p.height-1),a=Math.floor(sx),b=Math.floor(sy),a1=Math.min(a+1,p.width-1),b1=Math.min(b+1,p.height-1),fx=sx-a,fy=sy-b;
 return (value(p,a,b)*(1-fx)+value(p,a1,b)*fx)*(1-fy)+(value(p,a,b1)*(1-fx)+value(p,a1,b1)*fx)*fy;
}
function alloc(w:number,h:number,depth:number){if(w%2||h%2||w*h>3840*2160||w<2||h<2)throw Error('Planar geometry budget exceeded');return depth===10?new Uint16Array(w*h*3/2):new Uint8Array(w*h*3/2)}
export function planarTransform(planes:Plane[],w:number,h:number,input:Color,output:Color){
 const result=alloc(w,h,output.depth),n=w*h,q=n/4,convert=input.transfer!==output.transfer;
 if(!convert){if(input.depth!==output.depth||input.fullRange!==output.fullRange||input.primaries!==output.primaries)throw Error('Unexpected color change');
  let pos=0;for(let p=0;p<3;p++){const ww=p?w/2:w,hh=p?h/2:h;for(let y=0;y<hh;y++)for(let x=0;x<ww;x++)result[pos++]=Math.round(readScaled(planes[p],x,y,ww,hh))}return result;
 }
 if(output.transfer!=='pq')throw Error('Unsupported transfer conversion');
 const max=(1<<input.depth)-1,s=1<<(input.depth-8),y0=input.fullRange?0:16*s,yr=input.fullRange?max:219*s,cr=input.fullRange?max:224*s,mid=128*s;
 for(let cy=0;cy<h/2;cy++)for(let cx=0;cx<w/2;cx++){
  const cb=(readScaled(planes[1],cx,cy,w/2,h/2)-mid)/cr,cv=(readScaled(planes[2],cx,cy,w/2,h/2)-mid)/cr;let u=0,v=0;
  for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){const x=cx*2+dx,y=cy*2+dy,[l,a,b]=hdrPixel((readScaled(planes[0],x,y,w,h)-y0)/yr,cb,cv,input);result[y*w+x]=Math.round(64+l*876);u+=a;v+=b}
  const i=cy*w/2+cx;result[n+i]=Math.round(512+u/4*896);result[n+q+i]=Math.round(512+v/4*896);
 }return result;
}
export function makeFrame(data:Uint8Array|Uint16Array,w:number,h:number,c:Color,timestamp:number,duration:number){
 const bytes=c.depth===10?2:1,n=w*h*bytes,q=n/4;
 if(c.depth===8){
  // Prefer NV12 for hardware encoders; explicitly interleave chroma. Some
  // native paths accept I420 but corrupt the luma during conversion.
  const semi=new Uint8Array(n+2*q);semi.set(data.subarray(0,n),0);for(let i=0;i<q;i++){semi[n+2*i]=data[n+i];semi[n+2*i+1]=data[n+q+i]}
  try{return new VideoFrame(semi,{format:'NV12',codedWidth:w,codedHeight:h,timestamp,duration,colorSpace:webColor(c),layout:[{offset:0,stride:w},{offset:n,stride:w}]})}catch{}
 }
 return new VideoFrame(data,{format:c.depth===10?'I420P10':'I420',codedWidth:w,codedHeight:h,timestamp,duration,colorSpace:webColor(c),layout:[{offset:0,stride:w*bytes},{offset:n,stride:w/2*bytes},{offset:n+q,stride:w/2*bytes}]});
}
export async function convertFrame(frame:VideoFrame,w:number,h:number,input:Color,output:Color,duration:number){
 if(!sameColor(frame.colorSpace,input))throw Error('Decoded source color differs from container');
 const format=frame.format,depth=input.depth,w0=frame.visibleRect?.width??0,h0=frame.visibleRect?.height??0;
 if(!['I420','NV12','I420P10'].includes(format??'')||(depth===10)!==(format==='I420P10')||w0%2||h0%2||!w0||!h0||w0*h0>3840*2160)throw Error('Unsupported native pixel format');
 const bytes=depth===10?2:1,n=w0*h0*bytes,q=n/4;
 const desired=format==='NV12'?[{offset:0,stride:w0*bytes},{offset:n,stride:w0*bytes}]:[{offset:0,stride:w0*bytes},{offset:n,stride:w0/2*bytes},{offset:n+q,stride:w0/2*bytes}];
 const options={rect:frame.visibleRect!,layout:desired};
 const size=frame.allocationSize(options);if(size!==n+2*q||size>32*1024*1024)throw Error('Raw frame memory/layout budget');
 const buffer=new ArrayBuffer(size),layout=await frame.copyTo(buffer,options),data=depth===10?new Uint16Array(buffer):new Uint8Array(buffer);
 if(layout.length!==desired.length||layout.some((p,i)=>p.offset!==desired[i].offset||p.stride!==desired[i].stride))throw Error('Unexpected decoded planar layout');
 const plane=(i:number,width:number,height:number,step=1,extra=0)=>({data,offset:layout[i].offset/bytes+extra,stride:layout[i].stride/bytes,width,height,step});
 const planes=[plane(0,w0,h0),plane(1,w0/2,h0/2,format==='NV12'?2:1),format==='NV12'?plane(1,w0/2,h0/2,2,1):plane(2,w0/2,h0/2)];
 const transformed=planarTransform(planes,w,h,input,output);return makeFrame(transformed,w,h,output,frame.timestamp,duration);
}
