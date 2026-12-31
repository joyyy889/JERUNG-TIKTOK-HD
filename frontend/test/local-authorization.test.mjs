import test from 'node:test';
import assert from 'node:assert/strict';
import {localAuthorizationRoute} from '../server/processing.mjs';
const valid={size:1000,method:'jerung',target:'1080p',codecMode:'original',format:'mp4',id:'12345678-1234-1234-1234-123456789012'};
async function run(body={},account={plan:'trial',remaining:1},enabled=true){
 let code,result,seen;
 const authorize=enabled?async j=>{seen=j;return {token:'opaque',expiresAt:Date.now()+60000}}:undefined;
 await localAuthorizationRoute(async()=>account,authorize)({hd:{id:'verified'},body:{...valid,...body}},{sendStatus(n){code=n},json(x){result=x;code=200}});
 return {code,result,seen};
}
test('local authorization is fail closed and receives server-derived identity and plan',async()=>{
 assert.equal((await run({},undefined,false)).code,503);
 assert.equal((await run({}, {plan:'trial',remaining:0})).code,403);
 assert.equal((await run({}, {plan:'monthly',expiresAt:1})).code,403);
 assert.equal((await run({size:50000001})).code,413);
 assert.equal((await run({method:'hdr'})).code,200);
 assert.equal((await run({method:'hdr',codecMode:'optimized'})).code,400);
 assert.equal((await run({method:'resolution',target:'2160p'})).code,400);
 const pass=await run({userId:'attacker',plan:'lifetime'});assert.equal(pass.code,200);assert.equal(pass.seen.userId,'verified');assert.equal(pass.seen.plan,'trial');assert.equal(pass.result.token,'opaque');
});
