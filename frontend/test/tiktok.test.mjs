import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {videoLink,summary} from '../server/checker.mjs';
import {processingRoute} from '../server/processing.mjs';

test('checker accepts public TikTok domains only',()=>{
  assert.ok(videoLink('https://www.tiktok.com/@name/video/123'));
  assert.ok(videoLink('https://vt.tiktok.com/abc/'));
  for (const link of ['https://www.tiktok.com.evil.example/v','http://tiktok.com/v',
    'https://name@www.tiktok.com/v','https://www.tiktok.com/',null]) assert.equal(videoLink(link),false);
});

test('engagement uses likes, comments and shares per view without invented metadata',()=>{
  const post = {play_count:200,digg_count:10,comment_count:3,share_count:2,collect_count:4,
    cover:'https://example.org/cover',duration:8};
  const result = summary(post,null);
  assert.deepEqual(result.stats,{views:200,likes:10,comments:3,shares:2,saves:4,engagement:7.5});
  assert.equal(result.technical,null);
  assert.equal(result.thumbnail,null);
  assert.equal(summary({...post,play_count:0},null).stats.engagement,null);
  assert.equal(summary({...post,share_count:undefined},null).stats.engagement,null);
});

test('processing checks package limit before worker and forwards only reported progress',async()=>{
  const events = [];
  let size = 50000001;
  const req = Object.assign(Readable.from([]),{
    hd:{id:'test'},get:()=>String(size),query:{method:'jerung',target:'1080p',format:'mov'}
  });
  const res = {
    once(){}, type(){return this;},set(){}, sendStatus(code){return code;},
    write(data){events.push(JSON.parse(data));},end(){}
  };
  const route = processingRoute(()=>({plan:'trial',remaining:1}),async job=>{
    job.onProgress(42);
    job.onProgress(-1);
    return {download:'/download/result'};
  });
  assert.equal(await route(req,res),413);
  assert.deepEqual(events,[]);
  size--;
  await route(req,res);
  assert.deepEqual(events,[{percent:42},{download:'/download/result'}]);
  assert.equal(await processingRoute(null,null)(req,res),503);
});
