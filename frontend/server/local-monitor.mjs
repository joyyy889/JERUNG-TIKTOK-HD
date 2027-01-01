// Public operational counters, derived from local session rows only. Never a
// second subscription ledger, never per-viewer DB access or client telemetry.
const DAY=86400000, MYT=8*60*60*1000;
export const mytDayStart=ms=>Math.floor((ms+MYT)/DAY)*DAY-MYT;
export const LOCAL_MONITOR_QUERY=`SELECT
 (SELECT COUNT(*) FROM hd_local_jobs WHERE state='reserved' AND expires_ms>?) AS processing,
 (SELECT COUNT(*) FROM hd_local_jobs WHERE state='success' AND finished_ms>=? AND finished_ms<=?) AS today,
 (SELECT COUNT(*) FROM hd_local_jobs WHERE state='success') AS total`;
const count=n=>{const v=Number(n);if(!(typeof n==='number'||typeof n==='string'&&/^\d+$/.test(n))||!Number.isSafeInteger(v)||v<0)throw Error('Invalid monitor count');return v};

export function createLocalMonitor({pool,now=Date.now,intervalMs=15000,staleMs=45000,onChange=()=>{}}) {
  let snapshot=null,measuredAt=null,day=null,flight=null,dirty=false,timer=null,scheduled=null,closed=false;
  function read(){
    return snapshot && measuredAt!==null && now()-measuredAt<staleMs && day===mytDayStart(now())
      ? {...snapshot}:null;
  }
  const publish=()=>{try{onChange()}catch{/* telemetry cannot affect authorization */}};
  function refresh(){
    if(closed)return Promise.resolve();
    if(flight){dirty=true;return flight}
    flight=(async()=>{
      do{
        dirty=false;
        const at=now(),start=mytDayStart(at);
        try {
          const [[row]]=await pool.execute(LOCAL_MONITOR_QUERY,[at,start,at]);
          const processing=count(row.processing),today=count(row.today),total=count(row.total);
          if(today>total)throw Error('Inconsistent counters');
          if(!closed){snapshot={online:true,scope:'local',processing,today,total};measuredAt=at;day=start;}
        } catch {
          // Do not invent zeros or mark engine offline on an unknown DB result.
          snapshot=null;measuredAt=null;day=null;
        }
        if(!closed)publish();
      }while(dirty&&!closed);
    })().finally(()=>{flight=null});
    return flight;
  }
  function requestRefresh(){
    if(closed||scheduled)return;
    scheduled=setTimeout(()=>{scheduled=null;void refresh()},250);
    scheduled.unref?.();
  }
  function start(){
    if(closed||timer)return;
    timer=setInterval(()=>void refresh(),intervalMs);timer.unref?.();
    void refresh();
  }
  function close(){
    closed=true;clearInterval(timer);clearTimeout(scheduled);timer=null;scheduled=null;snapshot=null;
  }
  return {read,refresh,requestRefresh,start,close};
}
