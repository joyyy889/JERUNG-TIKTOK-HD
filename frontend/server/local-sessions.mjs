// Durable entitlement reservations. The host hooks must read and write the
// authoritative subscription ledger using the SAME database transaction.
// No new subscriptions are inferred from payment receipts.
import {createHmac,timingSafeEqual} from 'node:crypto';
export const LOCAL_LIMITS=Object.freeze({trial:50,monthly:300,lifetime:1000});
export class LocalError extends Error{constructor(status,message){super(message);this.status=status}}
const validId=id=>typeof id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id);
export function validateLocalJob(job,account,now=Date.now()){
 const plan=account?.plan;
 if(!Object.hasOwn(LOCAL_LIMITS,plan)||(plan==='trial'&&(!Number.isInteger(account.remaining)||account.remaining<=0||account.remaining>3))||(plan==='monthly'&&!(Number.isFinite(account.expiresAt)&&account.expiresAt>now)))throw new LocalError(403,'Not entitled');
 if(!Number.isSafeInteger(job.size)||job.size<=0||job.size>LOCAL_LIMITS[plan]*1000000)throw new LocalError(413,'Size limit');
 if(!validId(job.id)||!['mp4','mov'].includes(job.format)||!['jerung','resolution','hdr'].includes(job.method)||!['720p','1080p','1440p','2160p'].includes(job.target)||!['original','optimized'].includes(job.codecMode)||(job.method!=='jerung'&&job.codecMode!=='original')||(plan==='trial'&&job.method==='resolution'&&['1440p','2160p'].includes(job.target)))throw new LocalError(400,'Invalid local job');
 return plan;
}
export function createLocalSessionAdapter({pool,loadEntitlement,recordSuccess,secret,leaseMs=30*60_000,now=Date.now}){
 if(typeof loadEntitlement!=='function'||typeof recordSuccess!=='function'||typeof secret!=='string'||Buffer.byteLength(secret)<32||!Number.isInteger(leaseMs)||leaseMs<60_000||leaseMs>2*60*60_000)throw Error('Invalid local adapter configuration');
 const tokenFor=(user,id)=>createHmac('sha256',secret).update(JSON.stringify(['jerung-local-v1',user,id])).digest('base64url');
 const matchToken=(user,id,token)=>typeof token==='string'&&/^[A-Za-z0-9_-]{43}$/.test(token)&&timingSafeEqual(Buffer.from(token),Buffer.from(tokenFor(user,id)));
 async function transaction(userId,fn){
  const c=await pool.getConnection();try{await c.beginTransaction();
   // Stable per-account lock protects concurrent browser sessions, including
   // the trial reservation count and terminal transition.
   await c.execute('INSERT INTO hd_local_locks (customer_id) VALUES (?) ON DUPLICATE KEY UPDATE customer_id=customer_id',[userId]);
   await c.execute('SELECT customer_id FROM hd_local_locks WHERE customer_id=? FOR UPDATE',[userId]);
   const time=now();
   await c.execute("UPDATE hd_local_jobs SET state='expired',finished_ms=? WHERE customer_id=? AND state='reserved' AND expires_ms<=?",[time,userId,time]);
   const result=await fn(c,time);await c.commit();return result;
  }catch(e){await c.rollback();throw e}finally{c.release()}
 }
 const find=async(c,user,id)=>(await c.execute('SELECT * FROM hd_local_jobs WHERE customer_id=? AND job_id=? FOR UPDATE',[user,id]))[0][0];
 async function authorize(job){
  return transaction(job.userId,async(c,time)=>{
   const old=await find(c,job.userId,job.id);
   if(old){if(old.state!=='reserved'||Number(old.size_bytes)!==job.size||old.method!==job.method||old.target!==job.target||old.codec_mode!==job.codecMode||old.format!==job.format)throw new LocalError(409,'Job ID already used');return {token:tokenFor(job.userId,job.id),expiresAt:Number(old.expires_ms)}}
   const account=await loadEntitlement(c,job.userId),plan=validateLocalJob(job,account,time);
   const [[active]]=await c.execute("SELECT COUNT(*) AS count FROM hd_local_jobs WHERE customer_id=? AND state='reserved' AND expires_ms>?",[job.userId,time]);
   // One live job per account protects low-end client and shared usage.
   if(Number(active.count)>=1)throw new LocalError(409,'Another session is active');
   const expiresAt=Math.min(time+leaseMs,plan==='monthly'?account.expiresAt:Infinity);
   await c.execute('INSERT INTO hd_local_jobs (customer_id,job_id,plan,size_bytes,method,target,codec_mode,format,expires_ms,state) VALUES (?,?,?,?,?,?,?,?,?,?)',[job.userId,job.id,plan,job.size,job.method,job.target,job.codecMode,job.format,expiresAt,'reserved']);
   return {token:tokenFor(job.userId,job.id),expiresAt};
  })
 }
 async function settle({userId,id,token,outcome}){
  if(!validId(id)||!['success','cancelled','failed'].includes(outcome)||!matchToken(userId,id,token))throw new LocalError(403,'Invalid local session');
  return transaction(userId,async(c,time)=>{
   const job=await find(c,userId,id);if(!job)throw new LocalError(404,'Missing session');
   if(job.state===outcome)return {state:outcome,replayed:true};
   if(job.state!=='reserved')throw new LocalError(409,'Session already settled or expired');
   if(outcome==='success'){
    // Revalidate authoritative entitlement, not the client's claimed plan.
    const a=await loadEntitlement(c,userId),plan=validateLocalJob({id,size:Number(job.size_bytes),method:job.method,target:job.target,codecMode:job.codec_mode,format:job.format},a,time);
    if(plan!==job.plan)throw new LocalError(409,'Subscription changed');
    // Host must debit/update authoritative usage inside this transaction.
    // A thrown error rolls back both the usage update and terminal status.
    await recordSuccess(c,{userId,id,plan,now:time});
   }
   await c.execute('UPDATE hd_local_jobs SET state=?,finished_ms=? WHERE customer_id=? AND job_id=?',[outcome,time,userId,id]);
   return {state:outcome,replayed:false};
  })
 }
 return {authorize,settle};
}
