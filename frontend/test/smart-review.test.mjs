import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {once} from 'node:events';
import mysql from 'mysql2/promise';
import express from 'express';
import {mountSmartReviews,bridgeSignature,signReviewToken,verifyReviewToken} from '../server/smart-review.mjs';
const secret=randomBytes(32).toString('hex');
test('opaque signed token rejects forgery',()=>{
  const raw=randomBytes(32).toString('base64url'),signed=signReviewToken(secret,raw);
  assert.equal(verifyReviewToken(secret,signed),raw);
  assert.equal(verifyReviewToken(secret,raw),null);
  assert.equal(verifyReviewToken(secret,signed.slice(0,-1)+(signed.endsWith('a')?'b':'a')),null);
});
const connection=process.env.HD_TEST_SOCKET?{socketPath:process.env.HD_TEST_SOCKET,user:'root'}:
  process.env.HD_TEST_HOST?{host:process.env.HD_TEST_HOST,port:Number(process.env.HD_TEST_PORT||3306),user:process.env.HD_TEST_USER||'root',password:process.env.HD_TEST_PASSWORD||'',allowPublicKeyRetrieval:true}:null;
test('WS bridge: authenticated issue, preview-safe open, once-only claim and verified review submission',{skip:!connection},async t=>{
  const database='review_test_'+randomUUID().replaceAll('-','');
  const admin=await mysql.createConnection(connection);
  await admin.query('CREATE DATABASE '+database);
  const pool=mysql.createPool({...connection,database,multipleStatements:true});
  const app=express();app.set('trust proxy',1);
  const listener=app.listen(0,'127.0.0.1');await once(listener,'listening');
  t.after(async()=>{await new Promise(r=>listener.close(r));await pool.end();await admin.query('DROP DATABASE '+database);await admin.end()});
  const origin='http://127.0.0.1:'+listener.address().port;
  for(const path of ['001-reviews.sql','002-smart-review.sql','003-ws-review-rewards.sql'])await pool.query(await readFile(new URL('../../reviews/'+path,import.meta.url),'utf8'));
  mountSmartReviews(app,{pool,publicOrigin:origin,secret,rewardsEnabled:true});
  function signed(role,action,body,{nonce=randomBytes(16).toString('hex'),ts=String(Date.now()),key=secret}={}){
    const raw=JSON.stringify(body);
    return {method:'POST',headers:{'content-type':'application/json','x-review-role':role,'x-review-time':ts,'x-review-nonce':nonce,'x-review-signature':bridgeSignature(key,role,action,ts,nonce,raw)},body:raw};
  }
  const bridge=(role,action,body,opts)=>fetch(origin+'/api/ws/review-bridge/'+action,signed(role,action,body,opts));
  const browser=(path,token,body,source=origin)=>fetch(origin+'/api/ws/reviews'+path,{headers:{authorization:'Bearer '+token,origin:source,'content-type':'application/json'},...(body?{method:'POST',body:JSON.stringify(body)}:{})});
  const ids=[];
  for(const [idx,plan] of ['trial','weekly','monthly','lifetime'].entries()){
    const role=plan==='lifetime'?'lifetime':'trial';
    const callbackId=randomUUID(),lid=String(1234000+idx)+'@lid';
    const payload={lid,packageId:plan,successful:true,profileName:'Tester',callbackId};
    assert.equal((await bridge(role,'issue',payload,{key:randomBytes(32).toString('hex')})).status,403);
    assert.equal((await bridge(role,'issue',{...payload,successful:false})).status,400);
    const req=signed(role,'issue',payload);
    const issued=await fetch(origin+'/api/ws/review-bridge/issue',req);
    assert.equal(issued.status,200);
    const {token}=await issued.json();ids.push(callbackId);
    assert.equal((await fetch(origin+'/api/ws/review-bridge/issue',req)).status,409);
    assert.ok(!token.includes(lid));
    assert.equal((await browser('/me',token)).status,200);
    assert.equal((await (await browser('/me',token)).json()).packageId,plan);
    assert.equal((await browser('/me',token.split('.')[0])).status,403);
    assert.deepEqual((await (await bridge(role,'claim',{ids:[callbackId]})).json()).ids,[]);
    assert.equal((await browser('/opened',token)).status,404);
    assert.equal((await browser('/opened',token,{opened:true},'https://other.invalid')).status,403);
    assert.equal((await browser('/opened',token,{opened:true})).status,204);
    assert.equal((await browser('/opened',token,{opened:true})).status,204);
    if(plan==='trial')assert.deepEqual(await (await bridge('trial','rewards',{})).json(),{lids:[]});
    assert.deepEqual((await (await bridge(role==='trial'?'lifetime':'trial','claim',{ids:[callbackId]})).json()).ids,[]);
    assert.deepEqual((await (await bridge(role,'claim',{ids:[callbackId]})).json()).ids,[callbackId]);
    assert.deepEqual((await (await bridge(role,'claim',{ids:[callbackId]})).json()).ids,[]);
    assert.equal((await browser('/me',token,{displayName:'Tester',rating:5,comment:'Good',packageId:'lifetime'})).status,204);
    assert.equal((await browser('/me',token,{displayName:'Again',rating:1})).status,403);
  }
  const list=await (await fetch(origin+'/api/ws/reviews')).json();
  assert.equal(list.total,4);
  assert.deepEqual(new Set(list.reviews.map(r=>r.packageId)),new Set(['trial','weekly','monthly','lifetime']));
  assert.ok(list.reviews.every(r=>!JSON.stringify(r).includes('@lid')));
  // Opening/claiming the link does not reward; a submitted review does.
  assert.deepEqual(await (await bridge('trial','rewards',{})).json(),{lids:['1234000@lid']});
  assert.deepEqual(await (await bridge('trial','rewards',{})).json(),{lids:['1234000@lid']});
  assert.equal((await bridge('lifetime','rewards',{})).status,403);
  assert.equal((await bridge('trial','ack-rewards',{lids:['1234000@lid']})).status,200);
  assert.deepEqual(await (await bridge('trial','rewards',{})).json(),{lids:[]});
  const payload={lid:'1234999@lid',packageId:'trial',successful:true,profileName:'Tester',callbackId:randomUUID()};
  const fresh=await (await bridge('trial','issue',payload)).json();
  await pool.query('UPDATE review_tokens SET expires_at=UTC_TIMESTAMP(3)-INTERVAL 1 SECOND');
  assert.equal((await browser('/me',fresh.token)).status,403);
  assert.equal((await browser('/opened',fresh.token,{opened:true})).status,403);
});

test('WS bridge: signed in-chat submit stores one editable review per user',{skip:!connection},async t=>{
  const database='review_chat_'+randomUUID().replaceAll('-','');
  const admin=await mysql.createConnection(connection);
  await admin.query('CREATE DATABASE '+database);
  const pool=mysql.createPool({...connection,database,multipleStatements:true});
  const app=express();app.set('trust proxy',1);
  const listener=app.listen(0,'127.0.0.1');await once(listener,'listening');
  t.after(async()=>{await new Promise(r=>listener.close(r));await pool.end();await admin.query('DROP DATABASE '+database);await admin.end()});
  const origin='http://127.0.0.1:'+listener.address().port;
  for(const path of ['001-reviews.sql','002-smart-review.sql','003-ws-review-rewards.sql'])await pool.query(await readFile(new URL('../../reviews/'+path,import.meta.url),'utf8'));
  mountSmartReviews(app,{pool,publicOrigin:origin,secret,rewardsEnabled:true});
  function signed(role,action,body,key=secret){
    const raw=JSON.stringify(body),ts=String(Date.now()),nonce=randomBytes(16).toString('hex');
    return {method:'POST',headers:{'content-type':'application/json','x-review-role':role,'x-review-time':ts,
      'x-review-nonce':nonce,'x-review-signature':bridgeSignature(key,role,action,ts,nonce,raw)},body:raw};
  }
  const submit=(role,body,key)=>fetch(origin+'/api/ws/review-bridge/submit',signed(role,'submit',body,key));
  const valid={lid:'1234555@lid',packageId:'weekly',successful:true,profileName:'Chat User',rating:5,comment:'Great bot'};
  assert.equal((await submit('trial',valid,randomBytes(32).toString('hex'))).status,403);
  assert.equal((await submit('trial',{...valid,successful:false})).status,400);
  assert.equal((await submit('trial',{...valid,rating:6})).status,400);
  assert.equal((await submit('trial',{...valid,rating:5.5})).status,400);
  assert.equal((await submit('trial',{...valid,comment:'x'.repeat(301)})).status,400);
  assert.equal((await submit('lifetime',valid)).status,400);
  assert.equal((await submit('trial',{...valid,lid:'not-a-lid'})).status,400);
  const saved=await submit('trial',valid);
  assert.equal(saved.status,200);
  assert.deepEqual(await saved.json(),{saved:true});
  let list=await (await fetch(origin+'/api/ws/reviews')).json();
  assert.equal(list.total,1);
  assert.equal(list.reviews[0].displayName,'Chat User');
  assert.equal(list.reviews[0].rating,5);
  assert.equal(list.reviews[0].comment,'Great bot');
  assert.equal(list.reviews[0].packageId,'weekly');
  assert.ok(!JSON.stringify(list).includes('@lid'));
  assert.equal((await submit('trial',{...valid,rating:4,comment:'Edited in chat'})).status,200);
  list=await (await fetch(origin+'/api/ws/reviews')).json();
  assert.equal(list.total,1);
  assert.equal(list.reviews[0].rating,4);
  assert.equal(list.reviews[0].comment,'Edited in chat');
  assert.equal((await submit('lifetime',{lid:'1234666@lid',packageId:'lifetime',successful:true,profileName:'',rating:3})).status,200);
  list=await (await fetch(origin+'/api/ws/reviews')).json();
  assert.equal(list.total,2);
  assert.equal(list.reviews[0].displayName,'JERUNG HD User');
  assert.equal(list.reviews[0].packageId,'lifetime');
  const trial={...valid,lid:'1234777@lid',packageId:'trial',rating:1};
  const concurrent=await Promise.all([submit('trial',trial),submit('trial',trial)]);
  for(const response of concurrent)assert.deepEqual(await response.json(),{saved:true,rewardPending:true});
  const rewardRequest=(role,action,body)=>fetch(origin+'/api/ws/review-bridge/'+action,signed(role,action,body));
  assert.deepEqual(await (await rewardRequest('trial','rewards',{})).json(),{lids:[trial.lid]});
  assert.equal((await rewardRequest('lifetime','ack-rewards',{lids:[trial.lid]})).status,403);
  assert.equal((await rewardRequest('trial','ack-rewards',{lids:[trial.lid]})).status,200);
  assert.deepEqual(await (await submit('trial',{...trial,rating:5,comment:'Edit'})).json(),{saved:true});
  assert.deepEqual(await (await rewardRequest('trial','rewards',{})).json(),{lids:[]});

  // A failed outbox insert rolls back both the review and its subject.
  await pool.query('DROP TABLE ws_review_rewards');
  const failed={...trial,lid:'1234888@lid'};
  assert.equal((await submit('trial',failed)).status,500);
  const [[count]]=await pool.query("SELECT COUNT(*) as count FROM reviews WHERE service='ws' AND subject_id=?",[failed.lid]);
  assert.equal(count.count,0);
  const [[subject]]=await pool.query("SELECT COUNT(*) as count FROM review_subjects WHERE service='ws' AND subject_id=?",[failed.lid]);
  assert.equal(subject.count,0);
});


