import test from 'node:test';
import assert from 'node:assert/strict';
import {createWsMonitor,signature} from '../server/ws-monitor.mjs';
const secret='a'.repeat(64), base=Date.parse('2026-12-30T15:59:59Z');
const day=Date.parse('2026-12-29T16:00:00Z');
function packet(role,at,overrides={}){
  const raw=Buffer.from(JSON.stringify({online:true,processing:2,today:7,total:45,dayStart:day,todayComplete:false,...overrides}));
  return {role,time:String(at),raw,mac:signature(secret,role,String(at),raw.toString())};
}
test('two authenticated bot snapshots aggregate worker activity without double-counting shared DB totals',()=>{
  let clock=base;
  const monitor=createWsMonitor({secret,now:()=>clock});
  assert.equal(monitor.read(),null);
  assert.equal(monitor.accept(packet('trial',clock)),204);
  assert.deepEqual(monitor.read(),{online:null,bots:{trial:'online',lifetime:'unavailable'},processing:null,today:7,todayComplete:false,total:45});
  assert.equal(monitor.accept(packet('lifetime',clock,{online:false,processing:1})),204);
  assert.deepEqual(monitor.read(),{online:false,bots:{trial:'online',lifetime:'offline'},processing:3,today:7,todayComplete:false,total:45});
  assert.equal(monitor.accept(packet('trial',clock)),409);
  clock+=1000;
  const p=packet('trial',clock,{today:0,total:46,dayStart:day+86400000,todayComplete:true});
  assert.equal(monitor.accept(p),204);
  assert.equal(monitor.read().today,0);
  assert.equal(monitor.read().todayComplete,true);
  clock+=46000;
  assert.equal(monitor.read(),null);
});
test('forged, stale, future, oversize, unexpected fields and invalid counters are rejected',()=>{
  const monitor=createWsMonitor({secret,now:()=>base});
  const p=packet('trial',base);
  for(const invalid of [
    {...p,mac:'0'.repeat(64)},{...p,role:'lifetime'},{...p,raw:Buffer.from('{}')},
    packet('trial',base-31000),packet('trial',base+6000),{...p,raw:Buffer.alloc(1025)}
  ])assert.equal(monitor.accept(invalid),401);
  assert.equal(monitor.accept(packet('trial',base,{today:99})),400);
  assert.equal(monitor.accept(packet('trial',base,{lid:'12345@lid'})),400);
  assert.equal(monitor.accept(packet('trial',base,{processing:-1})),400);
  assert.equal(monitor.read(),null);
  assert.equal(createWsMonitor({now:()=>base}).accept(p),503);
});
test('a missed midnight or crashed bot never fabricates current daily counts or an online state',()=>{
  let clock=base;
  const monitor=createWsMonitor({secret,now:()=>clock});
  assert.equal(monitor.accept(packet('trial',clock)),204);
  clock+=1000;assert.equal(monitor.read().today,null);
  clock+=30000;
  assert.equal(monitor.accept(packet('lifetime',clock,{dayStart:day+86400000,today:2,total:47,processing:0,todayComplete:true})),204);
  clock+=15000;
  assert.deepEqual(monitor.read(),{online:null,bots:{trial:'unavailable',lifetime:'online'},processing:null,today:2,todayComplete:true,total:47});
});
