// No cloud provider or outbound upload is enabled. Estimates include BOTH transfers.
export type Estimate={localSeconds:number;queueSeconds:number;gpuSeconds:number;inputBytes:number;outputBytes:number;uploadBitsPerSecond:number;downloadBitsPerSecond:number};
export const CLOUD_GPU_ENABLED=false;
export function planGPU(x:Estimate,eligible=false){const valid=Object.values(x).every(n=>Number.isFinite(n)&&n>=0)&&x.uploadBitsPerSecond>0&&x.downloadBitsPerSecond>0;
 const total=valid?x.queueSeconds+x.gpuSeconds+8*x.inputBytes/x.uploadBitsPerSecond+8*x.outputBytes/x.downloadBitsPerSecond:Infinity;
 return {route:CLOUD_GPU_ENABLED&&eligible&&valid&&total<x.localSeconds?'gpu':'local',estimateSeconds:total,enabled:CLOUD_GPU_ENABLED};
}
export interface GPUProvider {
 authorize(job:{id:string;userId:string;operation:'hevc'|'hdr'|'resize';expiresAt:number;maximumBytes:number}):Promise<{uploadURL:string;token:string}>;
 start(token:string):Promise<void>;
 progress(token:string):Promise<{percent:number;status:'queued'|'running'|'done'|'failed';downloadURL?:string}>;
 cancel(token:string):Promise<void>;
 cleanup(token:string):Promise<void>;
}
