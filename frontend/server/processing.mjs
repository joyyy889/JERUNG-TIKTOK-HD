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

// The host MUST implement an atomic entitlement/quota reservation (including
// trial concurrency and expiration). Client claims never authorize a job.
// No adapter = no local processing, and no change to existing server routes.
export function localAuthorizationRoute(usage,authorizeLocal) {
 return async(req,res)=>{
  if(typeof authorizeLocal!=='function')return res.sendStatus(503);
  const a=await usage?.(req.hd.id),limits={trial:50,monthly:300,lifetime:1000};
  if(!Object.hasOwn(limits,a?.plan)||(a.plan==='trial'&&!(a.remaining>0))||(a.plan==='monthly'&&!(a.expiresAt>Date.now())))return res.sendStatus(403);
  const {size,method,target,codecMode,format,id}=req.body??{};
  if(!Number.isSafeInteger(size)||size<=0||size>limits[a.plan]*1000000)return res.sendStatus(413);
  if(typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id)||!['mp4','mov'].includes(format)||!['jerung','resolution'].includes(method)||
     !['720p','1080p','1440p','2160p'].includes(target)||!['original','optimized'].includes(codecMode)||
     (method==='resolution'&&codecMode!=='original')||(a.plan==='trial'&&method==='resolution'&&['1440p','2160p'].includes(target)))return res.sendStatus(400);
  try{
   // Host verifies subscription again under lock and reserves/debits the job.
   // It MUST reject a reused id and unauthenticated/expired usage.
   const permit=await authorizeLocal({userId:req.hd.id,plan:a.plan,id,size,method,target,codecMode,format});
   if(typeof permit?.token!=='string'||!permit.token||!Number.isFinite(permit.expiresAt)||permit.expiresAt<=Date.now())return res.sendStatus(403);
   res.json({token:permit.token,expiresAt:permit.expiresAt});
  }catch{return res.sendStatus(503)}
 };
}
