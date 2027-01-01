import {createHash,createHmac,timingSafeEqual,randomBytes} from 'node:crypto';
import express from 'express';
import {rateLimit} from 'express-rate-limit';
import {normalizeLid,reviewStore,reviewInput,validPackage,enqueueTrialReviewReward} from '../../reviews/store.mjs';

const opaque = /^[A-Za-z0-9_-]{43}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const hex = /^[0-9a-f]{64}$/;
const hash = value => createHash('sha256').update(value).digest();
export const readySecret = secret => typeof secret==='string' && hex.test(secret);
const hmac = (secret,message) => createHmac('sha256',Buffer.from(secret,'hex')).update(message).digest('hex');
const equalHex = (a,b) => typeof a==='string' && hex.test(a) && timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
const sig = (secret,token) => hmac(secret,'jerung-review-link-v1\n'+token);
export function signReviewToken(secret,token){return token+'.'+sig(secret,token)}
export function verifyReviewToken(secret,credential){
  if(typeof credential!=='string')return null;
  const [token,signature,...rest]=credential.split('.');
  return rest.length===0 && opaque.test(token) && equalHex(signature,sig(secret,token)) ? token : null;
}
export function bridgeSignature(secret,role,action,timestamp,nonce,raw){
  return hmac(secret,['jerung-review-bridge-v1',role,action,timestamp,nonce,raw].join('\n'));
}
async function rows(db,sql,args=[]){return (await db.execute(sql,args))[0]}
async function txn(pool,fn){
  const conn=await pool.getConnection();
  try{await conn.beginTransaction();const result=await fn(conn);await conn.commit();return result}
  catch(e){await conn.rollback();throw e}finally{conn.release()}
}

export function mountSmartReviews(app,{pool,publicOrigin,secret,rewardsEnabled=false}){
  if(!readySecret(secret))return false;
  const origin=new URL(publicOrigin).origin;
  let dateReady=false,nextDateCheck=0;
  async function packageDatesReady(){
    if(Date.now()<nextDateCheck)return dateReady;
    try{await rows(pool,'SELECT upgraded_at FROM ws_review_package_upgrades LIMIT 0');dateReady=true}
    catch{dateReady=false}
    nextDateCheck=Date.now()+60000;
    return dateReady;
  }
  const store=reviewStore(pool,{wsRewards:rewardsEnabled,wsPackageDates:packageDatesReady});
  const router=express.Router();
  const limit=(n)=>rateLimit({limit:n,windowMs:60000,standardHeaders:'draft-7',legacyHeaders:false});
  router.use((_req,res,next)=>{res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex'});next()});
  const signedToken=req=>verifyReviewToken(secret,req.get('authorization')?.match(/^Bearer (\S+)$/)?.[1]);
  const browserPost=(req,res,next)=>req.get('origin')===origin && req.is('application/json') ? next():res.sendStatus(403);
  const parse=express.json({limit:'4kb'});
  router.get('/reviews',limit(60),async(req,res)=>{
    const {package:packageId,rating:rawRating,offset:rawOffset='0'}=req.query;
    if((packageId!==undefined&&!validPackage('ws',packageId)) ||
       (rawRating!==undefined&&(typeof rawRating!=='string'||!(/^[1-5]$/).test(rawRating))) ||
       typeof rawOffset!=='string'||!(/^\d{1,9}$/).test(rawOffset))return res.sendStatus(400);
    res.json(await store.list('ws',{packageId,rating:rawRating===undefined?undefined:Number(rawRating),offset:Number(rawOffset)}));
  });
  router.get('/reviews/me',limit(60),async(req,res)=>{
    const token=signedToken(req);
    const details=token&&await store.form('ws',token);
    res.status(details?200:403).json(details||null);
  });
  router.post('/reviews/me',limit(30),browserPost,parse,async(req,res)=>{
    const token=signedToken(req),input=reviewInput(req.body);
    if(!input)return res.sendStatus(400);
    if(!token||!await store.submit('ws',token,input))return res.sendStatus(403);
    // A submitted review is also positive evidence of a real visit. Keep the
    // successful submit even if the best-effort deletion acknowledgement fails.
    try{await rows(pool,`UPDATE ws_review_callbacks SET opened_at=COALESCE(opened_at,UTC_TIMESTAMP(3))
      WHERE token_hash=? AND expires_at>UTC_TIMESTAMP(3)`,[hash(token)])}catch{}
    res.sendStatus(204);
  });
  // Only a POST with the signed bearer and same-origin browser request can
  // acknowledge opening. GET (including previews) never changes callback state.
  router.post('/reviews/opened',limit(60),browserPost,parse,async(req,res)=>{
    const token=signedToken(req);
    if(!token||req.body?.opened!==true)return res.sendStatus(403);
    if(!await store.form('ws',token))return res.sendStatus(403);
    await rows(pool,`UPDATE ws_review_callbacks c JOIN review_tokens t ON c.token_hash=t.token_hash
      SET c.opened_at=UTC_TIMESTAMP(3) WHERE c.token_hash=? AND c.opened_at IS NULL
      AND c.expires_at>UTC_TIMESTAMP(3) AND t.expires_at>UTC_TIMESTAMP(3)`,[hash(token)]);
    res.sendStatus(204);
  });
  router.post('/review-bridge/:action',limit(240),express.raw({type:'application/json',limit:'8kb'}),async(req,res)=>{
    const {action}=req.params,role=req.get('x-review-role'),ts=req.get('x-review-time'),nonce=req.get('x-review-nonce');
    if(!['issue','auto-issue','sync-packages','claim','submit','rewards','ack-rewards'].includes(action)||!['trial','lifetime'].includes(role)||
      !/^\d{13}$/.test(ts||'')||Math.abs(Date.now()-Number(ts))>60000||
      !/^[0-9a-f]{32}$/.test(nonce||'')||!Buffer.isBuffer(req.body))return res.sendStatus(403);
    const raw=req.body.toString('utf8');
    if(!equalHex(req.get('x-review-signature'),bridgeSignature(secret,role,action,ts,nonce,raw)))return res.sendStatus(403);
    let data;try{data=JSON.parse(raw)}catch{return res.sendStatus(400)}
    if(!data||typeof data!=='object'||Array.isArray(data))return res.sendStatus(400);
    // Persist nonce before processing. A captured authenticated request cannot be replayed.
    await rows(pool,'DELETE FROM ws_review_nonces WHERE expires_at<=UTC_TIMESTAMP(3) LIMIT 100');
    try{await rows(pool,'INSERT INTO ws_review_nonces (nonce,expires_at) VALUES (?,UTC_TIMESTAMP(3)+INTERVAL 3 MINUTE)',[nonce])}
    catch(e){if(e.code==='ER_DUP_ENTRY')return res.sendStatus(409);throw e}
    await rows(pool,'DELETE FROM ws_review_callbacks WHERE expires_at<=UTC_TIMESTAMP(3) LIMIT 100');
    // This signed bridge is used only by BOT 1. Reading is non-destructive;
    // acknowledgement follows the bot's committed quota transaction.
    if(action==='rewards'||action==='ack-rewards'){
      if(role!=='trial')return res.sendStatus(403);
      if(!rewardsEnabled)return res.json({lids:[]});
      if(action==='rewards'){
        const pending=await rows(pool,`SELECT lid FROM ws_review_rewards WHERE acknowledged_at IS NULL
          ORDER BY created_at,lid LIMIT 50`);
        return res.json({lids:pending.map(row=>row.lid)});
      }
      const lids=data.lids;
      if(!Array.isArray(lids)||lids.length<1||lids.length>50||lids.some(lid=>
        typeof lid!=='string'||lid.length>120||normalizeLid(lid)!==lid))return res.sendStatus(400);
      await rows(pool,`UPDATE ws_review_rewards SET acknowledged_at=UTC_TIMESTAMP(3)
        WHERE acknowledged_at IS NULL AND lid IN (${lids.map(()=>'?').join(',')})`,lids);
      return res.json({acknowledged:true});
    }
    if(action==='sync-packages'){
      // BOT1 owns the shared subscription ledger. Keep the original review
      // date/content, and accept only verified paid upgrades, never stale
      // downgrades. Record the activation timestamp, not the sync time.
      if(role!=='trial')return res.sendStatus(403);
      const subjects=data.subjects;
      if(!Array.isArray(subjects)||subjects.length<1||subjects.length>20||
         subjects.some(s=>!s||typeof s.lid!=='string'||s.lid.length>120||normalizeLid(s.lid)!==s.lid||
           !['weekly','monthly','lifetime'].includes(s.packageId)||
           !Number.isSafeInteger(s.upgradedAt)||s.upgradedAt<946684800000||s.upgradedAt>Date.now()+60000)||
         new Set(subjects.map(s=>s.lid)).size!==subjects.length)return res.sendStatus(400);
      const rank={trial:0,weekly:1,monthly:2,lifetime:3};
      async function sync(withDate){
        await txn(pool,async db=>{
          for(const {lid,packageId,upgradedAt} of subjects){
            const [subject]=await rows(db,"SELECT package_id FROM review_subjects WHERE service='ws' AND subject_id=? FOR UPDATE",[lid]);
            if(!subject||rank[subject.package_id]>rank[packageId])continue;
            if(rank[subject.package_id]<rank[packageId])
              await rows(db,"UPDATE review_subjects SET package_id=? WHERE service='ws' AND subject_id=?",[packageId,lid]);
            if(withDate)await rows(db,`INSERT INTO ws_review_package_upgrades(subject_id,package_id,upgraded_at)
              VALUES (?,?,?) ON DUPLICATE KEY UPDATE
              package_id=IF(VALUES(upgraded_at)>upgraded_at,VALUES(package_id),package_id),
              upgraded_at=GREATEST(upgraded_at,VALUES(upgraded_at))`,[lid,packageId,upgradedAt]);
          }
        });
      }
      let dateStored=await packageDatesReady();
      if(dateStored){
        try{await sync(true)}
        catch(e){
          // An additive schema/grant rollout must not break existing reviews
          // or lose the durable activation timestamp in the bot outbox.
          if(!['ER_NO_SUCH_TABLE','ER_TABLEACCESS_DENIED_ERROR','ER_COLUMNACCESS_DENIED_ERROR','ER_DBACCESS_DENIED_ERROR'].includes(e.code))throw e;
          dateStored=false;dateReady=false;nextDateCheck=Date.now()+60000;
          await sync(false);
        }
      }else await sync(false);
      return res.json({synced:true,dateStored});
    }
    if(action==='issue'||action==='auto-issue'){
      const automatic=action==='auto-issue';
      const {lid,packageId,callbackId,profileName}=data;
      if(typeof lid!=='string'||lid.length>120||normalizeLid(lid)!==lid||
         !validPackage('ws',packageId)||(role==='lifetime')!==(packageId==='lifetime')||
         typeof callbackId!=='string'||!uuid.test(callbackId)||data.successful!==true||
         typeof profileName!=='string'||[...profileName].length>80||
         (automatic&&(!Number.isSafeInteger(data.successfulVideos)||data.successfulVideos<10)))return res.sendStatus(400);
      const token=randomBytes(32).toString('base64url'),digest=hash(token);
      let skipped=null;
      try{
        skipped=await txn(pool,async db=>{
          // Only the authenticated bot can set a package or successful-video flag.
          await rows(db,`INSERT INTO review_subjects(service,subject_id,package_id,profile_name,ws_has_success)
            VALUES ('ws',?,?,?,TRUE) ON DUPLICATE KEY UPDATE package_id=VALUES(package_id),
            profile_name=COALESCE(NULLIF(VALUES(profile_name),''),profile_name),ws_has_success=TRUE`,[lid,packageId,profileName]);
          // Subject lock serializes automatic issuance with ordinary review
          // transactions. Never invalidate a manual link or solicit a reviewer.
          if(automatic){
            const [review]=await rows(db,"SELECT 1 AS present FROM reviews WHERE service='ws' AND subject_id=? LIMIT 1 FOR UPDATE",[lid]);
            if(review)return "already-reviewed";
            const [active]=await rows(db,"SELECT 1 AS present FROM review_tokens WHERE service='ws' AND subject_id=? AND expires_at>UTC_TIMESTAMP(3) LIMIT 1 FOR UPDATE",[lid]);
            if(active)return "active-link";
          }
          await rows(db,`INSERT INTO review_tokens(service,subject_id,token_hash,expires_at)
            VALUES ('ws',?,?,UTC_TIMESTAMP(3)+INTERVAL 15 MINUTE)
            ON DUPLICATE KEY UPDATE token_hash=VALUES(token_hash),expires_at=VALUES(expires_at)`,[lid,digest]);
          await rows(db,`INSERT INTO ws_review_callbacks(callback_id,bot_role,token_hash,expires_at)
            VALUES (?,?,?,UTC_TIMESTAMP(3)+INTERVAL 15 MINUTE)`,[callbackId,role,digest]);
        });
      }catch(e){if(e.code==='ER_DUP_ENTRY')return res.sendStatus(409);throw e}
      if(skipped)return res.json({automatic:true,skipped});
      return res.json(automatic?{automatic:true,token:signReviewToken(secret,token)}:{token:signReviewToken(secret,token)});
    }
    if(action==='submit'){
      // A second review place: the bot forwards a rating typed in the chat
      // directly, without a browser link. The bot signature is the verification.
      const {lid,packageId,profileName,rating,comment}=data;
      if(typeof lid!=='string'||lid.length>120||normalizeLid(lid)!==lid||
         !validPackage('ws',packageId)||(role==='lifetime')!==(packageId==='lifetime')||
         data.successful!==true||typeof profileName!=='string'||[...profileName].length>80)return res.sendStatus(400);
      const input=reviewInput({displayName:profileName.trim()||'JERUNG HD User',rating,comment:comment??''});
      if(!input)return res.sendStatus(400);
      const rewardPending=await txn(pool,async db=>{
        await rows(db,`INSERT INTO review_subjects(service,subject_id,package_id,profile_name,ws_has_success)
          VALUES ('ws',?,?,?,TRUE) ON DUPLICATE KEY UPDATE package_id=VALUES(package_id),
          profile_name=COALESCE(NULLIF(VALUES(profile_name),''),profile_name),ws_has_success=TRUE`,[lid,packageId,profileName]);
        await rows(db,`INSERT INTO reviews(id,service,subject_id,display_name,rating,comment,created_at,updated_at)
          VALUES (UUID(),'ws',?,?,?,?,UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))
          ON DUPLICATE KEY UPDATE display_name=VALUES(display_name),rating=VALUES(rating),
            comment=VALUES(comment),updated_at=VALUES(updated_at)`,[lid,input.displayName,input.rating,input.comment]);
        if(rewardsEnabled&&role==='trial'&&packageId==='trial'){
          await enqueueTrialReviewReward(db,lid);
          const [pending]=await rows(db,'SELECT lid FROM ws_review_rewards WHERE lid=? AND acknowledged_at IS NULL',[lid]);
          return Boolean(pending);
        }
        return false;
      });
      return res.json(rewardPending?{saved:true,rewardPending:true}:{saved:true});
    }
    const ids=data.ids;
    if(!Array.isArray(ids)||ids.length<1||ids.length>50||ids.some(id=>typeof id!=='string'||!uuid.test(id)))return res.sendStatus(400);
    const claimed=await txn(pool,async db=>{
      const placeholders=ids.map(()=>'?').join(',');
      const events=await rows(db,`SELECT callback_id FROM ws_review_callbacks WHERE bot_role=?
        AND callback_id IN (${placeholders}) AND opened_at IS NOT NULL AND claimed_at IS NULL
        AND expires_at>UTC_TIMESTAMP(3) FOR UPDATE`,[role,...ids]);
      const result=events.map(event=>event.callback_id);
      if(result.length)await rows(db,`UPDATE ws_review_callbacks SET claimed_at=UTC_TIMESTAMP(3)
        WHERE bot_role=? AND callback_id IN (${result.map(()=>'?').join(',')})`,[role,...result]);
      return result;
    });
    res.json({ids:claimed});
  });
  router.use((err,_req,res,next)=>{if(res.headersSent)return next(err);res.sendStatus([400,413].includes(err.status)?err.status:500)});
  app.use('/api/ws',router);
  return true;
}

