import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createWsMonitorStream} from '../server/ws-monitor-sse.mjs';
class Response extends EventEmitter {
  chunks=[]; destroyed=false; writableEnded=false;
  writeHead(status,headers){this.status=status;this.headers=headers;}
  write(chunk){this.chunks.push(chunk);return !this.slow;}
  destroy(){this.destroyed=true;this.emit('close');}
  end(){this.writableEnded=true;}
}
const wait=ms=>new Promise(r=>setTimeout(r,ms));
test('SSE initial snapshot, dedupe, one shared broadcast, heartbeat, stale/reset, cap and cleanup',async()=>{
  let data={processing:1,today:7,total:45};
  const stream=createWsMonitorStream({read:()=>data},{maxClients:2,heartbeatMs:10,tickMs:5});
  const a=new Response(),b=new Response(),c=new Response();
  try{
    stream.open({},a);stream.open({},b);stream.open({},c);
    assert.equal(a.headers['X-Accel-Buffering'],'no');
    assert.equal(c.status,503);assert.equal(stream.size(),2);
    assert.match(a.chunks[0],/event: snapshot/);
    stream.publish();assert.equal(a.chunks.length,1);
    data={processing:0,today:8,total:46};stream.publish();
    assert.equal(a.chunks[1],b.chunks[1]);
    assert.match(a.chunks[1],/"processing":0,"today":8,"total":46/);
    await wait(40);assert.ok(a.chunks.some(x=>x.includes('event: heartbeat')));
    data=null;await wait(30);assert.ok(a.chunks.some(x=>x.includes('data: null')));
    b.slow=true;data={processing:2};stream.publish();
    assert.equal(b.destroyed,true);assert.equal(stream.size(),1);
    a.destroy();assert.equal(stream.size(),0);
    const d=new Response();stream.open({},d);assert.match(d.chunks[0],/"processing":2/);
  }finally{stream.close();}
});
