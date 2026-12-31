// The host owns quota reservations, worker execution and private download storage.
export function processingRoute(usage,processVideo) {
  return async (req,res) => {
    if (!processVideo) return res.sendStatus(503);
    const account = await usage?.(req.hd.id);
    const limits = new Map([['trial',50],['monthly',300],['lifetime',1000]]);
    const plan = account?.plan;
    if (!limits.has(plan) || (plan==='trial' && !(account.remaining>0)) ||
        (plan==='monthly' && !(account.expiresAt>Date.now()))) return res.sendStatus(403);
    const size = Number(req.get('content-length'));
    const {method,target,format,codecMode='original'} = req.query;
    if (!Number.isSafeInteger(size) || size<=0 || size>limits.get(plan)*1000000) return res.sendStatus(413);
    if (!['original','optimized'].includes(codecMode) || (codecMode==='optimized'&&method!=='jerung') ||
        !['mp4','mov'].includes(format) || !['jerung','hdr','resolution'].includes(method) ||
        !['720p','1080p','1440p','2160p'].includes(target) ||
        (plan==='trial' && method==='resolution' && !['720p','1080p'].includes(target))) return res.sendStatus(400);
    if (codecMode==='optimized' && processVideo.supportsCodecOptimization !== true) return res.sendStatus(503);
    const cancel = new AbortController();
    res.once('close',()=>cancel.abort());
    res.type('application/x-ndjson').set('X-Accel-Buffering','no');
    const send = event => {
      if (!res.destroyed && !res.writableEnded) res.write(JSON.stringify(event)+'\n');
    };
    try {
      const output = await processVideo({
        userId:req.hd.id,plan,method,target,format,codecMode,size,input:req,signal:cancel.signal,
        onProgress:percent=>{
          if (Number.isFinite(percent) && percent>=0 && percent<=100) send({percent});
        }
      });
      if (typeof output?.download !== 'string' || !output.download.startsWith('/')) throw new Error('Missing output');
      send({download:output.download});
    } catch { send({error:true}); }
    res.end();
  };
}

// Local routes are available only with a complete authoritative adapter.
import {validateLocalJob,LocalError} from './local-sessions.mjs';
const status=e=>e instanceof LocalError?e.status:503;
export function localAuthorizationRoute(usage,authorizeLocal) {
 return async(req,res)=>{
  if(typeof authorizeLocal!=='function')return res.sendStatus(503);
  try{
   const a=await usage?.(req.hd.id),{size,method,target,codecMode,format,id}=req.body??{};
   const job={userId:req.hd.id,size,method,target,codecMode,format,id};
   const plan=validateLocalJob(job,a);
   const permit=await authorizeLocal({...job,plan});
   if(typeof permit?.token!=='string'||!permit.token||!Number.isFinite(permit.expiresAt)||permit.expiresAt<=Date.now())return res.sendStatus(403);
   res.json({token:permit.token,expiresAt:permit.expiresAt});
  }catch(e){return res.sendStatus(status(e))}
 };
}
export function localSettlementRoute(settleLocal){
 return async(req,res)=>{
  if(typeof settleLocal!=='function')return res.sendStatus(503);
  const {id,token,outcome}=req.body??{};
  if(typeof id!=='string'||typeof token!=='string'||!['success','failed','cancelled'].includes(outcome))return res.sendStatus(400);
  try{const result=await settleLocal({userId:req.hd.id,id,token,outcome});if(result?.state!==outcome)return res.sendStatus(409);res.json(result)}
  catch(e){res.sendStatus(status(e))}
 };
}
