import {createHmac,timingSafeEqual} from 'node:crypto';

const ROLES=['trial','lifetime'];
const DAY_MS=86400000, MYT_OFFSET_MS=8*60*60*1000;
const FRESH_MS=45000, PAST_MS=30000, FUTURE_MS=5000;
const dayStart=at=>Math.floor((at+MYT_OFFSET_MS)/DAY_MS)*DAY_MS-MYT_OFFSET_MS;
const validCount=n=>Number.isSafeInteger(n)&&n>=0;
export const signature=(secret,role,at,raw)=>createHmac('sha256',Buffer.from(secret,'hex'))
  .update(['jerung-ws-monitor-v1',role,at,raw].join('\n')).digest('hex');

// Keep at most two small snapshots in memory. A restart requires fresh
// heartbeats; stale values are not invented, and the browser never receives
// the bridge key, authorisation headers, or private bot database fields.
export function createWsMonitor({secret,now=Date.now}={}){
  const enabled=typeof secret==='string'&&/^[0-9a-f]{64}$/.test(secret);
  const snapshots=new Map();
  let metrics=null, maintenance=null;
  function accept({role,time,mac,raw,version=1}){
    if(!enabled)return 503;
    if(!ROLES.includes(role)||typeof time!=='string'||!/^\d{13}$/.test(time)||
      typeof mac!=='string'||!/^[0-9a-f]{64}$/.test(mac)||!Buffer.isBuffer(raw)||raw.length>1024)return 401;
    const at=Number(time),received=now();
    if(at<received-PAST_MS||at>received+FUTURE_MS)return 401;
    const expected=signature(secret,role,time,raw.toString('utf8'));
    if(!timingSafeEqual(Buffer.from(mac,'hex'),Buffer.from(expected,'hex')))return 401;
    if(snapshots.has(role)&&at<=snapshots.get(role).at)return 409;
    let data;try{data=JSON.parse(raw.toString('utf8'));}catch{return 400;}
    const fields=['online','processing','today','total','dayStart','todayComplete'];
    if(version===2)fields.push('metricsAt','maintenance');
    if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==fields.length||
      !fields.every(k=>Object.hasOwn(data,k))||typeof data.online!=='boolean'||
      !validCount(data.processing)||data.processing>1000||!validCount(data.today)||
      !validCount(data.total)||data.today>data.total||typeof data.todayComplete!=='boolean'||
      !Number.isSafeInteger(data.dayStart)||
      ![dayStart(at),dayStart(at-DAY_MS)].includes(data.dayStart))return 400;
    const metricsAt=version===2?data.metricsAt:at;
    if(!Number.isSafeInteger(metricsAt)||metricsAt>at||metricsAt<=0||
      (version===2&&typeof data.maintenance!=='boolean'))return 400;
    snapshots.set(role,{at,received,data,version});
    // Status events can reuse cached counters. Never mistake a send time for
    // the time those shared counters were read. Both roles read the same DB.
    if(!metrics||metricsAt>metrics.at||
      (metricsAt===metrics.at&&data.total>=metrics.data.total&&
       (data.dayStart!==metrics.data.dayStart||data.today>=metrics.data.today))){
      metrics={at:metricsAt,data};
    }
    if(version===2&&(!maintenance||metricsAt>maintenance.at||
      (metricsAt===maintenance.at&&data.maintenance===maintenance.value))){
      maintenance={at:metricsAt,value:data.maintenance};
    }
    return 204;
  }
  function read(){
    const time=now();
    const recent=role=>{
      const s=snapshots.get(role);
      return s&&time-s.at<FRESH_MS&&time-s.received<FRESH_MS?s:null;
    };
    const trial=recent('trial'),lifetime=recent('lifetime');
    if(!trial&&!lifetime)return null;
    const maintenanceFresh=maintenance&&time-maintenance.at<FRESH_MS;
    const state=s=>!s?'unavailable':!s.data.online||(maintenanceFresh&&maintenance.value)?'offline':
      s.version===2&&!maintenanceFresh?'unavailable':'online';
    const trialState=state(trial),lifetimeState=state(lifetime);
    // BOT 1 and BOT 2 read the SAME shared aggregate counters. Never add
    // these totals twice; only the independent active worker counts are added.
    const latest=metrics&&time-metrics.at<FRESH_MS?metrics.data:null;
    const currentDay=latest?.dayStart===dayStart(time);
    return {
      online:trialState==='unavailable'||lifetimeState==='unavailable'?null:trialState==='online'&&lifetimeState==='online',
      bots:{trial:trialState,lifetime:lifetimeState},
      processing:trial&&lifetime?trial.data.processing+lifetime.data.processing:null,
      today:currentDay?latest.today:null,
      todayComplete:currentDay&&latest.todayComplete,
      total:latest?.total??null
    };
  }
  return {enabled,accept,read};
}
