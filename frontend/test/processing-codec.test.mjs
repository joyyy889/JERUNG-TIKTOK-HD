import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {processingRoute} from '../server/processing.mjs';

async function dispatch(query,capable=true,plan='trial'){
 let received, response;
 const adapter=Object.assign(async job=>{received=job;return {download:'/private/file'}},{supportsCodecOptimization:capable});
 const req={hd:{id:'user'},query:{format:'mp4',method:'jerung',target:'1080p',...query},get:()=>100};
 const res=Object.assign(new EventEmitter(),{sendStatus:n=>{response=n},type(){return this},set(){return this},write(){},end(){response=200}});
 await processingRoute(async()=>({plan,remaining:1}),adapter)(req,res);
 return {received,response};
}
test('processing passes explicit consent and defaults to Original; rejects incompatible or disabled modes',async()=>{
 assert.equal((await dispatch({})).received.codecMode,'original');
 assert.equal((await dispatch({codecMode:'optimized'})).received.codecMode,'optimized');
 assert.equal((await dispatch({codecMode:'optimized'},false)).response,503);
 assert.equal((await dispatch({codecMode:'optimized',method:'hdr'})).response,400);
 assert.equal((await dispatch({codecMode:['optimized','original']})).response,400);
 assert.equal((await dispatch({codecMode:'optimized'},true,'unknown')).response,403);
 assert.equal((await dispatch({method:'resolution',target:'2160p'})).response,400);
});
