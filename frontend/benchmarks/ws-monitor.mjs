// Isolated localhost benchmark. No production traffic or database credentials.
// Run: node frontend/benchmarks/ws-monitor.mjs [sample seconds, default 10]
import http from 'node:http';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {createWsMonitor,signature} from '../server/ws-monitor.mjs';
import {createWsMonitorStream} from '../server/ws-monitor-sse.mjs';

if(process.argv[2]==='--server'){
  const secret='a'.repeat(64),monitor=createWsMonitor({secret}),stream=createWsMonitorStream(monitor);
  let seq=0,requests=0,measurement,started;
  function event(){
    const at=Date.now(),dayStart=Math.floor((at+28800000)/86400000)*86400000-28800000;
    seq++;
    for(const role of ['trial','lifetime']){
      const raw=Buffer.from(JSON.stringify({online:true,processing:role==='trial'?seq%3:0,
        today:seq,total:10000+seq,dayStart,todayComplete:true,metricsAt:at,maintenance:false}));
      const time=String(at);
      const status=monitor.accept({role,time,raw,mac:signature(secret,role,time,raw.toString()),version:2});
      if(status!==204)throw Error('snapshot rejected: '+status);
    }
    process.send({event:10000+seq,at});
    stream.publish();
  }
  event();setInterval(event,1000);
  const server=http.createServer((req,res)=>{
    if(req.url==='/api/hd/monitor/ws/events')stream.open(req,res);
    else if(req.url==='/api/hd/monitor/ws'){
      requests++;res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'private, no-store'});
      res.end(JSON.stringify(monitor.read()));
    }else{res.writeHead(404);res.end();}
  });
  server.listen(0,'127.0.0.1',()=>process.send({port:server.address().port}));
  process.on('message',cmd=>{
    if(cmd==='start'){requests=0;measurement=process.cpuUsage();started=process.hrtime.bigint();process.send({started:true,at:Date.now()});}
    if(cmd==='stop'){
      const elapsed=Number(process.hrtime.bigint()-started)/1e9,cpu=process.cpuUsage(measurement);
      process.send({elapsed,cpuPct:(cpu.user+cpu.system)/1e6/elapsed*100,requests,rssMB:process.memoryUsage().rss/1048576,connections:stream.size()});
    }
  });
}else{
  const seconds=Number(process.argv[2]||10);
  if(!Number.isFinite(seconds)||seconds<5)throw Error('sample must be at least 5 seconds');
  function signal(child,key){return new Promise(resolve=>{const handler=m=>{if(Object.hasOwn(m,key)){child.off('message',handler);resolve(m);}};child.on('message',handler);});}
  const percentile=(values,p)=>values.length?values.slice().sort((a,b)=>a-b)[Math.min(values.length-1,Math.ceil(values.length*p)-1)]:null;
  async function run(n,mode){
    const child=fork(fileURLToPath(import.meta.url),['--server'],{stdio:['ignore','ignore','inherit','ipc']});
    const events=new Map(),received=[],seen=Array.from({length:n},()=>new Set());let errors=0,active=true,measuring=false;
    child.on('message',m=>{if(m.event)events.set(m.event,m.at);});
    const {port}=await signal(child,'port'),agent=new http.Agent({keepAlive:true,maxSockets:n,maxFreeSockets:n});
    const timers=[],streams=[];
    function observe(i,data){
      if(!measuring||!data||seen[i].has(data.total))return;
      seen[i].add(data.total);received.push([data.total,Date.now()]);
    }
    function pull(i){
      if(!active)return;
      http.get({host:'127.0.0.1',port,path:'/api/hd/monitor/ws',agent},res=>{
        let body='';res.on('data',b=>body+=b);res.on('end',()=>{try{observe(i,JSON.parse(body));}catch{errors++;}});
      }).on('error',()=>{if(active)errors++;});
    }
    try{
      if(mode==='sse'){
        await Promise.all(Array.from({length:n},(_,i)=>new Promise((resolve,reject)=>{
          const req=http.get({host:'127.0.0.1',port,path:'/api/hd/monitor/ws/events',agent:false},res=>{
            let buffer='';res.setEncoding('utf8');res.on('data',chunk=>{
              buffer+=chunk;let end;
              while((end=buffer.indexOf('\n\n'))!==-1){
                const frame=buffer.slice(0,end);buffer=buffer.slice(end+2);
                if(frame.startsWith('event: snapshot\n')){try{observe(i,JSON.parse(frame.split('\ndata: ')[1]));}catch{errors++;}}
              }
            });resolve();
          });req.on('error',e=>{if(active){errors++;reject(e);}});streams.push(req);
        })));
      }else{
        const period=mode==='1s'?1000:15000;
        for(let i=0;i<n;i++)timers.push(setTimeout(()=>{pull(i);timers.push(setInterval(()=>pull(i),period));},Math.floor(i*period/n)));
      }
      await sleep(1000);
      const start=signal(child,'started');child.send('start');const {at}=await start;measuring=true;
      await sleep(seconds*1000);
      measuring=false;const stop=signal(child,'cpuPct');child.send('stop');const result=await stop;
      const latencies=received.filter(([id])=>events.get(id)>=at).map(([id,t])=>Math.max(0,t-events.get(id)));
      const expected=[...events.values()].filter(t=>t>=at&&t<at+seconds*1000).length*n;
      console.log(JSON.stringify({viewers:n,mode,...result,errors,observed:latencies.length,expected,
        p50Ms:percentile(latencies,.5),p95Ms:percentile(latencies,.95)}));
    }finally{
      active=false;for(const t of timers){clearTimeout(t);clearInterval(t);}
      for(const req of streams)req.destroy();
      agent.destroy();child.kill();await once(child,'exit');
    }
  }
  for(const n of [10,100,500])for(const mode of ['15s','1s','sse'])await run(n,mode);
}
