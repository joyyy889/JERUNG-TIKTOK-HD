import test from 'node:test';
import assert from 'node:assert/strict';
import {bindAuthoritativeLedger,validateLedgerProjection} from '../server/local-ledger.mjs';
import {prepareLocalHost} from '../server/local-host.mjs';
import {createLocalMonitor,mytDayStart,LOCAL_MONITOR_QUERY} from '../server/local-monitor.mjs';
import {validateLocalJob,createLocalSessionAdapter} from '../server/local-sessions.mjs';
import {once} from 'node:events';
import express from 'express';
import {mountHD} from '../server/routes.mjs';
const id='12345678-1234-1234-1234-123456789012';
const job={userId:'google:fixture',id,size:50000000,format:'mp4',method:'jerung',target:'1080p',codecMode:'original'};
const trial={plan:'trial',remaining:3,resetAt:null};
const env={HD_LOCAL_PROCESSING:'1',HD_LOCAL_LEDGER_MODULE:'/app/ledger.mjs',HD_LOCAL_SESSION_SECRET:'a'.repeat(64)};

test('strict ledger projection: no default entitlement, no payment-derived plan, no private extra fields',()=>{
 assert.equal(validateLedgerProjection(null),null);
 assert.deepEqual(validateLedgerProjection({...trial,email:'not exposed'}),trial);
 assert.deepEqual(validateLedgerProjection({plan:'lifetime',processed:0,secret:'not exposed'}),{plan:'lifetime',processed:0});
 for(const bad of [undefined,{}, {plan:'trial',remaining:4},{plan:'trial',remaining:2,resetAt:null},
   {plan:'monthly',processed:0,expiresAt:'1234'},{plan:'lifetime',processed:-1},{plan:'weekly'}])
   assert.throws(()=>validateLedgerProjection(bad),/Invalid ledger/);
 assert.throws(()=>bindAuthoritativeLedger({},{}),/Incomplete/);
});

test('contract uses host pool/transaction, propagates debit rejection',async()=>{
 const pool={},connection={},seen=[];
 const hooks=bindAuthoritativeLedger({
   usage:(p,u)=>{assert.equal(p,pool);assert.equal(u,job.userId);return trial},
   loadEntitlement:(c,u)=>{assert.equal(c,connection);assert.equal(u,job.userId);return trial},
   recordSuccess:(c,j)=>{assert.equal(c,connection);seen.push(j);return false}
 },pool);
 assert.deepEqual(await hooks.usage(job.userId),trial);
 assert.deepEqual(await hooks.loadEntitlement(connection,job.userId),trial);
 const outcome={userId:job.userId,id,plan:'trial',now:Date.now()};
 await assert.rejects(hooks.recordSuccess(connection,outcome),/rejected/);assert.deepEqual(seen,[outcome]);
});

test('package limits and expiry are enforced against server projection',()=>{
 const at=Date.now(),monthly={plan:'monthly',processed:0,expiresAt:at+1};
 assert.equal(validateLocalJob(job,trial,at),'trial');
 assert.throws(()=>validateLocalJob({...job,size:50000001},trial,at),e=>e.status===413);
 assert.throws(()=>validateLocalJob({...job,method:'resolution',target:'1440p'},trial,at),e=>e.status===400);
 assert.throws(()=>validateLocalJob(job,{...trial,remaining:0},at),e=>e.status===403);
 assert.equal(validateLocalJob({...job,size:300000000},monthly,at),'monthly');
 assert.throws(()=>validateLocalJob({...job,size:300000001},monthly,at),e=>e.status===413);
 assert.throws(()=>validateLocalJob(job,monthly,at+1),e=>e.status===403);
 assert.equal(validateLocalJob({...job,size:1000000000},{plan:'lifetime',processed:0},at),'lifetime');
 assert.throws(()=>validateLocalJob({...job,size:1000000001},{plan:'lifetime',processed:0},at),e=>e.status===413);
 const noPool={getConnection(){assert.fail('malformed input must not acquire DB connection')}};
 const adapter=createLocalSessionAdapter({pool:noPool,loadEntitlement:()=>trial,recordSuccess:()=>{},secret:env.HD_LOCAL_SESSION_SECRET});
 return Promise.all([
  assert.rejects(adapter.authorize({...job,id:'invalid'}),e=>e.status===400),
  assert.rejects(adapter.authorize({...job,userId:'x'.repeat(129)}),e=>e.status===403),
  assert.rejects(adapter.settle({userId:'',id,token:'x',outcome:'success'}),e=>e.status===403)
 ]);
});

test('flag off imports nothing and touches no DB; enabled requires verified configuration and tables',async t=>{
 const nope=()=>assert.fail('flag-off must not access host resources');
 assert.equal(await prepareLocalHost({env:{...env,HD_LOCAL_PROCESSING:'0'},pool:{query:nope,execute:nope},oauthReady:false,importLedger:nope}),null);
 assert.equal(await prepareLocalHost({env:{},pool:{query:nope,execute:nope},oauthReady:true,importLedger:nope}),null);
 await assert.rejects(prepareLocalHost({env,pool:{query:nope},oauthReady:false,importLedger:nope}),/requires Google/);
 await assert.rejects(prepareLocalHost({env:{...env,HD_LOCAL_LEDGER_MODULE:'data:text/javascript,foo'},pool:{query:nope},oauthReady:true,importLedger:nope}),/absolute/);
 const ledger={usage:()=>trial,loadEntitlement:()=>trial,recordSuccess:()=>{}};
 await assert.rejects(prepareLocalHost({env,pool:{query:nope},oauthReady:true,importLedger:()=>({})}),/Incomplete/);
 await assert.rejects(prepareLocalHost({env,pool:{query(){throw Error('migration missing')}},oauthReady:true,importLedger:()=>ledger}),/migration missing/);
 const tables=[];
 const pool={query:async sql=>{tables.push(sql)},execute:async()=>[[{processing:0,today:0,total:0}]]};
 const h=await prepareLocalHost({env,pool,oauthReady:true,importLedger:path=>{assert.equal(path,env.HD_LOCAL_LEDGER_MODULE);return ledger}});
 t.after(()=>h.close());
 await h.monitor.refresh();
 assert.equal(tables.length,2);assert.deepEqual(await h.options.usage(job.userId),trial);
 assert.deepEqual(h.monitor.read(),{online:true,scope:'local',processing:0,today:0,total:0});
});

test('local monitor reconciles MYT midnight, stale/errors and shared in-flight reads',async()=>{
 let at=Date.parse('2026-12-31T15:59:59Z'),calls=0,release,pending=true,fail=false;
 const pool={async execute(sql,params){
   calls++;assert.equal(sql,LOCAL_MONITOR_QUERY);assert.deepEqual(params,[at,mytDayStart(at),at]);
   if(pending){pending=false;await new Promise(r=>release=r)}
   if(fail)throw Error('db unavailable');
   return [[{processing:'2',today:'1',total:'4',privateField:'never returned'}]];
 }};
 const monitor=createLocalMonitor({pool,now:()=>at});
 assert.equal(monitor.read(),null);
 const first=monitor.refresh(),second=monitor.refresh();
 assert.equal(first,second);assert.equal(calls,1);
 release();await first;assert.equal(calls,2);
 const expected={online:true,scope:'local',processing:2,today:1,total:4};
 assert.deepEqual(monitor.read(),expected);monitor.read().total=999;assert.deepEqual(monitor.read(),expected);
 at+=1001;assert.equal(monitor.read(),null,'MYT midnight invalidates previous day');
 await monitor.refresh();assert.deepEqual(monitor.read(),expected);
 at+=45000;assert.equal(monitor.read(),null,'expired snapshot is unavailable');
 await monitor.refresh();fail=true;await monitor.refresh();assert.equal(monitor.read(),null);
 monitor.close();await monitor.refresh();assert.equal(monitor.read(),null);
});

test('public TT snapshots whitelist local counters; unknown data does not become zero',async t=>{
 const app=express(),server=app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close());
 const origin='http://127.0.0.1:'+server.address().port;
 let data={online:true,scope:'local',processing:2,today:1,total:4,customer:'private'};
 mountHD(app,{pool:{execute(){assert.fail('public monitor should not access pool')}},publicOrigin:origin,
   authenticate(){assert.fail('public monitor should not authenticate')},monitor:service=>service==='tt'?data:null});
 const get=()=>fetch(origin+'/api/hd/monitor/tt');
 assert.deepEqual(await(await get()).json(),{online:true,scope:'local',processing:2,today:1,total:4});
 data=null;assert.equal((await get()).status,503);
});
