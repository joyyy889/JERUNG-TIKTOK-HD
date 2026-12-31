// Existing Adaptive Bitrate V1, isolated without tuning for a future V2 policy.
type BitrateInput={inputRate:number;inputPixels:number;outputPixels:number;fps:number;depth:number;optimized:boolean};
export function adaptiveBitrateV1({inputRate,inputPixels,outputPixels,fps,depth,optimized}:BitrateInput):number{
 const px=outputPixels*fps,density=inputRate/(inputPixels*fps);
 // Coarse complexity proxy: don't cut already-efficient video by a fixed percentage.
 const factor=Math.min(1.8,Math.max(.75,Math.sqrt(density/.12))),base=px*(fps>=50?.095:.12)*factor*(depth===10?1.25:1);
 return Math.round(Math.max(250000,optimized?Math.min(inputRate,Math.max(inputRate*.60,base)):base));
}
