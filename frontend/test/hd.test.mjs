import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import mysql from 'mysql2/promise';
import express from 'express';
import sharp from 'sharp';
import {mountHD} from '../server/routes.mjs';

const socketPath = process.env.HD_TEST_SOCKET;
const host = process.env.HD_TEST_HOST;
const hostConfig = host ? {
  host,
  port: Number(process.env.HD_TEST_PORT || 3306),
  user: process.env.HD_TEST_USER || 'root',
  password: process.env.HD_TEST_PASSWORD || '',
  // MySQL 8 caches the password hash; without TLS the server key has to be
  // fetched over the same connection.
  allowPublicKeyRetrieval: process.env.HD_TEST_ALLOW_PUBLIC_KEY !== 'false',
} : null;
const connection = socketPath ? {socketPath,user:'root'} : hostConfig;
test('HD accounts, image persistence, referral routing and server permissions',{skip:!connection},async t=>{
  const database = 'hd_test_'+randomUUID().replaceAll('-','');
  const admin = await mysql.createConnection(connection);
  await admin.query('CREATE DATABASE '+database);
  const pool = mysql.createPool({...connection,database,multipleStatements:true});
  const app = express();
  const listener = app.listen(0,'127.0.0.1');
  t.after(async()=>{
    listener.close();
    await pool.end();
    await admin.query('DROP DATABASE '+database);
    await admin.end();
  });
  await once(listener,'listening');
  const origin = 'http://127.0.0.1:'+listener.address().port;
  await pool.query(await readFile(new URL('../server/schema.sql',import.meta.url),'utf8'));
  const actors = {
    a:{id:'a',role:'admin'},b:{id:'b',role:'admin'},owner:{id:'o',role:'owner'},
    user:{id:'u',provider:'google',emailVerified:true,email:'verified@example.org'},
    blocked:{id:'d',role:'owner',disabled:true}
  };
  mountHD(app,{publicOrigin:origin,pool,authenticate:req=>actors[req.get('actor')],
    usage:()=>({plan:'trial',remaining:2,resetAt:Date.now()+60000}),
    monitor:service=>service==='ws'?{online:true,processing:2,today:7,total:45}:null});
  const request = (actor,path,body,source=origin)=>fetch(origin+'/api/hd/'+path,{
    headers:{actor,origin:source,'Content-Type':'application/json'},
    ...(body?{method:'POST',body:JSON.stringify(body)}:{})
  });
  async function json(...args) {
    const response = await request(...args);
    assert.ok(response.ok, args[1]+' '+response.status);
    return response.json();
  }
  const jpeg = await sharp({create:{width:800,height:800,channels:3,background:'#123456'}}).jpeg().toBuffer();
  const image = 'data:image/jpeg;base64,'+jpeg.toString('base64');
  assert.equal((await json('user','account')).usage.remaining,2);
  assert.equal((await json('user','monitor/ws')).total,45);
  assert.equal((await request('user','monitor/tt')).status,503);
  assert.equal((await request('user','admin/profile')).status,403);
  assert.equal((await request('blocked','admin/requests')).status,403);
  const a = await json('a','admin/profile');
  const b = await json('b','admin/profile');
  assert.notEqual(a.referral,b.referral);
  const ref = '?ref='+a.referral;
  assert.equal((await request('user','recipient'+ref)).status,404);
  assert.equal((await request('a','admin/avatar',{avatar:image},'https://invalid.example')).status,403);
  assert.equal((await request('a','admin/avatar',{avatar:'broken'})).status,400);
  await json('a','admin/avatar',{avatar:image});
  const {avatar} = await json('a','admin/profile');
  assert.equal((await sharp(Buffer.from(avatar.slice(23),'base64')).metadata()).width,512);
  assert.equal((await json('b','admin/profile')).avatar,null);
  assert.equal((await json('a','admin/avatar',{avatar:null})).avatar,null);
  const details = {recipient:'Receiver A',whatsapp:'0123456789',qr:image};
  await json('a','admin/profile',details);
  const {revision,recipient} = await json('user','recipient'+ref);
  assert.equal(recipient,details.recipient);
  const input = {plan:'Monthly',fullName:'Customer',whatsapp:'0123456789',receipt:image,revision,
    email:'fake@example.org',admin_id:'b',amount_sen:1};
  assert.equal((await request('a','requests'+ref,input)).status,401);
  assert.equal((await request('user','requests'+ref,{...input,whatsapp:'+60123456789'})).status,400);
  const {id} = await json('user','requests'+ref,input);
  await json('a','admin/profile',details);
  assert.equal((await request('user','requests'+ref,input)).status,409);
  const mine = await json('a','admin/requests');
  assert.equal(mine.rows[0].email,actors.user.email);
  assert.equal(mine.rows[0].amount_sen,1990);
  assert.equal(mine.revenue,undefined);
  assert.equal((await json('b','admin/requests?admin_id=a')).rows.length,0);
  const receipt = 'admin/requests/'+id+'/receipt';
  assert.equal((await request('b',receipt)).status,404);
  assert.equal((await request('owner',receipt)).status,200);
  assert.equal((await json('owner','admin/requests')).revenue,0);
  await pool.execute("UPDATE hd_requests SET status='activated' WHERE id=?",[id]);
  assert.equal((await json('owner','admin/requests')).revenue,1990);
});

test('public WS monitor supports partial live data without exposing private fields or changing TT', async t=>{
  const {createWsMonitor,signature}=await import('../server/ws-monitor.mjs');
  const secret='b'.repeat(64), at=Date.parse('2026-12-30T10:00:00Z');
  const monitor=createWsMonitor({secret,now:()=>at});
  const app=express();
  const listener=app.listen(0,'127.0.0.1');
  t.after(()=>listener.close());
  await once(listener,'listening');
  const origin='http://127.0.0.1:'+listener.address().port;
  app.post('/api/ws/monitor/snapshot',express.raw({type:'application/json',limit:'1kb'}),(req,res)=>{
    res.sendStatus(monitor.accept({role:req.get('x-monitor-role'),time:req.get('x-monitor-time'),
      mac:req.get('x-monitor-signature'),raw:req.body}));
  });
  mountHD(app,{publicOrigin:origin,pool:{execute:()=>assert.fail('monitor must not read website database')},
    authenticate:()=>null,monitor:service=>service==='ws'?monitor.read():null});
  const get=path=>fetch(origin+'/api/hd/monitor/'+path);
  assert.equal((await get('ws')).status,503);
  const raw=JSON.stringify({online:true,processing:1,today:8,total:50,
    dayStart:Date.parse('2026-12-29T16:00:00Z'),todayComplete:true});
  const post=mac=>fetch(origin+'/api/ws/monitor/snapshot',{method:'POST',body:raw,
    headers:{'content-type':'application/json','x-monitor-role':'trial','x-monitor-time':String(at),'x-monitor-signature':mac}});
  assert.equal((await post('0'.repeat(64))).status,401);
  assert.equal((await post(signature(secret,'trial',String(at),raw))).status,204);
  const result=await get('ws');
  assert.equal(result.status,200);assert.match(result.headers.get('cache-control'),/no-store/);
  assert.deepEqual(await result.json(),{online:null,processing:null,today:8,total:50,todayComplete:true,bots:{trial:'online',lifetime:'unavailable'}});
  assert.equal((await get('tt')).status,503);
});

test('public homepage favicon references square PNG asset',async()=>{
  const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
  assert.match(html,/<link rel="icon" type="image\/png" sizes="192x192" href="\/favicon\.png">/);
  const icon=await sharp(await readFile(new URL('../public/favicon.png',import.meta.url))).metadata();
  assert.equal(icon.format,'png');
  assert.equal(icon.width,192);
  assert.equal(icon.height,192);
});
