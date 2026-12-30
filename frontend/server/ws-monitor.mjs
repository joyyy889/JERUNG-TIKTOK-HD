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
  function accept({role,time,mac,raw}){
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
    if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==fields.length||
      !fields.every(k=>Object.hasOwn(data,k))||typeof data.online!=='boolean'||
      !validCount(data.processing)||data.processing>1000||!validCount(data.today)||
      !validCount(data.total)||data.today>data.total||typeof data.todayComplete!=='boolean'||
      !Number.isSafeInteger(data.dayStart)||
      ![dayStart(at),dayStart(at-DAY_MS)].includes(data.dayStart))return 400;
    snapshots.set(role,{at,received,data});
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
    const state=s=>s?s.data.online?'online':'offline':'unavailable';
    // BOT 1 and BOT 2 read the SAME shared aggregate counters. Never add
    // these totals twice; only the independent active worker counts are added.
    const latest=[trial,lifetime].filter(Boolean).sort((a,b)=>b.at-a.at)[0].data;
    const currentDay=latest.dayStart===dayStart(time);
    return {
      online:trial&&lifetime?trial.data.online&&lifetime.data.online:null,
      bots:{trial:state(trial),lifetime:state(lifetime)},
      processing:trial&&lifetime?trial.data.processing+lifetime.data.processing:null,
      today:currentDay?latest.today:null,
      todayComplete:currentDay&&latest.todayComplete,
      total:latest.total
    };
  }
  return {enabled,accept,read};
}
