// Public aggregate stream: one connection per viewer, bounded memory, no DB.
export function createWsMonitorStream(monitor,{maxClients=1000,heartbeatMs=15000,tickMs=1000}={}){
  const clients=new Set();
  let last='',frame='',timer=null,lastHeartbeat=0;
  function remove(res){
    clients.delete(res);
    if(!clients.size){clearInterval(timer);timer=null;}
  }
  function write(res,chunk){
    try{
      // A slow receiver must reconnect for the newest snapshot, not build a queue.
      if(res.destroyed||res.writableEnded||!res.write(chunk)){remove(res);res.destroy();return false;}
      return true;
    }catch{remove(res);res.destroy();return false;}
  }
  function publish(){
    if(!clients.size)return;
    const json=JSON.stringify(monitor.read());
    if(json===last)return;
    last=json;frame='event: snapshot\ndata: '+json+'\n\n';
    for(const res of clients)write(res,frame);
  }
  function tick(){
    publish(); // Also catches stale bots and MYT midnight without new packets.
    const now=Date.now();
    if(now-lastHeartbeat>=heartbeatMs){
      lastHeartbeat=now;
      for(const res of clients)write(res,'event: heartbeat\ndata: {}\n\n');
    }
  }
  function open(req,res){
    if(clients.size>=maxClients){
      res.writeHead(503,{'Cache-Control':'no-store','Retry-After':'15'});
      res.end();return;
    }
    res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8',
      'Cache-Control':'no-cache, no-store, no-transform','X-Accel-Buffering':'no'});
    res.setTimeout?.(0);
    res.on('close',()=>remove(res));
    res.on('error',()=>remove(res));
    // First compute an up-to-date frame for any existing clients, then send
    // the latest complete snapshot to the new viewer (no replay/delta needed).
    if(clients.size)publish();
    else{
      last=JSON.stringify(monitor.read());
      frame='event: snapshot\ndata: '+last+'\n\n';
    }
    clients.add(res);
    if(!write(res,'retry: 15000\n\n'+frame))return;
    if(!timer){
      lastHeartbeat=Date.now();
      timer=setInterval(tick,tickMs);timer.unref?.();
    }
  }
  function close(){
    clearInterval(timer);timer=null;
    for(const res of clients)res.destroy();
    clients.clear();
  }
  return {open,publish,close,size:()=>clients.size};
}
