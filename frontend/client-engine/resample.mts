// Streaming 44.1 -> 48 kHz windowed-sinc interpolation with rational phase.
// Bounded 16-source-sample radius; carries filter history across AAC frames.
const R=16,PHASES=160,STEP=147;
const weights=Array.from({length:PHASES},(_,phase)=>{
 const frac=phase/PHASES,a=new Float64Array(2*R);let sum=0;
 for(let j=0;j<a.length;j++){const x=j-(R-1)-frac,sinc=x===0?1:Math.sin(Math.PI*x)/(Math.PI*x),window=Math.abs(x)<R?.5+.5*Math.cos(Math.PI*x/R):0;a[j]=sinc*window;sum+=a[j]}
 return a.map(v=>v/sum);
});
export class StereoResampler {
 private left:number[]=[];private right:number[]=[];private base=0;private source=0;private output=0;
 push(l:Float32Array,r:Float32Array,emit:(l:number,r:number)=>void){if(l.length!==r.length||l.length>8192)throw Error('Invalid resample block');for(let i=0;i<l.length;i++){this.left.push(l[i]);this.right.push(r[i]);this.source++}this.drain(false,emit)}
 finish(emit:(l:number,r:number)=>void){this.drain(true,emit)}
 get frames(){return this.output}
 private drain(final:boolean,emit:(l:number,r:number)=>void){
  const target=Math.round(this.source*PHASES/STEP);
  while(this.output<target){
   const phase=this.output*STEP,center=Math.floor(phase/PHASES);
   if(!final&&center+R>=this.source)break;
   const coeff=weights[phase%PHASES];let l=0,r=0;
   for(let j=0;j<coeff.length;j++){const index=Math.min(this.source-1,Math.max(0,center+j-(R-1)))-this.base;if(index<0||index>=this.left.length)throw Error('Resampler history mismatch');l+=coeff[j]*this.left[index];r+=coeff[j]*this.right[index]}
   emit(Math.max(-1,Math.min(1,l)),Math.max(-1,Math.min(1,r)));this.output++;
  }
  const keep=Math.max(0,Math.floor(this.output*STEP/PHASES)-R-this.base);
  if(keep){this.left.splice(0,keep);this.right.splice(0,keep);this.base+=keep}
 }
}
