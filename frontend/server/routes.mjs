import {checker} from './checker.mjs';
import {processingRoute,localAuthorizationRoute,localSettlementRoute} from './processing.mjs';
import express from 'express';
import sharp from 'sharp';
import { randomBytes, randomUUID } from 'node:crypto';

const phone = /^\d{8,15}$/;
const prices = new Map([['Monthly',1990],['Lifetime',4990]]);
const dataURL = bytes => bytes ? 'data:image/jpeg;base64,' + bytes.toString('base64') : null;
const invalid = () => { throw Object.assign(new Error('Invalid input'), {status:400}); };
function name(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 120) invalid();
  return value.trim();
}
async function image(value, size) {
  if (typeof value !== 'string' || !value.startsWith('data:image/jpeg;base64,')) invalid();
  try {
    const bytes = Buffer.from(value.slice(23), 'base64');
    const input = sharp(bytes, {limitInputPixels: 4096000});
    if ((await input.metadata()).format !== 'jpeg') invalid();
    return await input.rotate().resize(size,size,{fit:'inside',withoutEnlargement:true}).jpeg({quality:90}).toBuffer();
  } catch { invalid(); }
}

export function mountHD(app, {pool, publicOrigin, authenticate, usage, monitor, defaultReferral, googleLogin, processVideo, authorizeLocal, settleLocal, adminBridge}) {
  const api = express.Router();
  const origin = new URL(publicOrigin).origin;
  const query = async (sql, args=[]) => (await pool.execute(sql,args))[0];
  api.use((req,res,next) => {
    res.set('Cache-Control','private, no-store');
    if (req.method === 'POST' && (req.get('origin') !== origin || !(req.path==='/process' ? req.is('application/octet-stream') : req.is('application/json'))))
      return res.sendStatus(403);
    next();
  });
  api.post('/checker',express.json({limit:'8kb'}),checker);
  api.get('/monitor/:service', async (req,res) => {
    const service = req.params.service;
    if (!['ws','tt'].includes(service)) return res.sendStatus(404);
    const data = await monitor?.(service);
    // WS alone may report a partial snapshot if one bot is unavailable.
    // Only known operational fields are returned; TT's contract is unchanged.
    if (service === 'ws' && data?.bots) {
      const {online,processing,today,total,todayComplete,bots}=data;
      const states=['online','offline','unavailable'];
      const partialCount=n=>n===null||(Number.isSafeInteger(n)&&n>=0);
      if (![true,false,null].includes(online)||![processing,today,total].every(partialCount)||
          typeof todayComplete!=='boolean'||!states.includes(bots.trial)||!states.includes(bots.lifetime))
        return res.sendStatus(503);
      return res.json({online,processing,today,total,todayComplete,
        bots:{trial:bots.trial,lifetime:bots.lifetime}});
    }
    if (!data || typeof data.online !== 'boolean' ||
        ![data.processing,data.today,data.total].every(n=>Number.isSafeInteger(n)&&n>=0))
      return res.sendStatus(503);
    const {online,processing,today,total} = data;
    res.json({online,processing,today,total,...(service==='tt'&&data.scope==='local'?{scope:'local'}:{})});
  });
  api.use(async (req,res,next) => {
    const user = await authenticate(req);
    if (user?.id && !user.disabled) req.hd = user;
    next();
  });
  const google = user => user?.provider === 'google' && user.emailVerified === true && user.email;
  api.get('/account', async (req,res) => {
    if (!google(req.hd)) return res.json({login:googleLogin || null});
    const data = await usage?.(req.hd.id);
    const result = {email:req.hd.email, now:Date.now(),processing:typeof processVideo==='function'};
    if(localConfigured){result.localProcessing=true;result.processing=true;}
    if (data && ['trial','monthly','lifetime'].includes(data.plan)) {
      const {plan,remaining,resetAt,processed,expiresAt} = data;
      if (plan === 'trial' && Number.isInteger(remaining) && remaining >= 0 && remaining <= 3 &&
          (Number.isFinite(resetAt) || (remaining === 3 && resetAt == null))) {
        result.usage = {plan,remaining,resetAt};
      } else if (plan !== 'trial' && Number.isSafeInteger(processed) && processed >= 0 &&
                 (plan === 'lifetime' || Number.isFinite(expiresAt))) {
        result.usage = {plan,processed,expiresAt};
      }
    }
    res.json(result);
  });
  const parse = express.json({limit:'6mb'});
  const customer = (req,res,next) => google(req.hd) ? next() : res.sendStatus(401);
  api.post('/process',customer,processingRoute(usage,processVideo));
  const localConfigured=typeof authorizeLocal==='function'&&typeof settleLocal==='function'&&typeof usage==='function';
  api.post('/local-authorize',customer,express.json({limit:'4kb'}),localAuthorizationRoute(usage,localConfigured?authorizeLocal:undefined));
  api.post('/local-settle',customer,express.json({limit:'4kb'}),localSettlementRoute(localConfigured?settleLocal:undefined));
  function ref(req) {
    const code = req.query.ref ?? defaultReferral;
    if (typeof code !== 'string' || !/^[a-f0-9]{32}$/.test(code)) invalid();
    return code;
  }
  api.get('/recipient', customer, async (req,res) => {
    const [row] = await query('SELECT referral,revision,recipient,whatsapp,qr FROM hd_profiles WHERE referral=?',[ref(req)]);
    if (!row?.qr || !row.recipient || !row.whatsapp) return res.sendStatus(404);
    res.json({...row,qr:dataURL(row.qr)});
  });
  api.post('/requests', customer, parse, async (req,res) => {
    const {plan,fullName,whatsapp,receipt,revision} = req.body;
    if (!prices.has(plan) || typeof whatsapp !== 'string' || !phone.test(whatsapp) || !Number.isInteger(revision)) invalid();
    const id = randomUUID();
    const saved = await query(`INSERT INTO hd_requests
      (id,admin_id,customer_id,email,full_name,whatsapp,package_id,amount_sen,recipient,receipt)
      SELECT ?,admin_id,?,?,?,?,?,?,recipient,? FROM hd_profiles
      WHERE referral=? AND revision=? AND qr IS NOT NULL AND recipient<>'' AND whatsapp<>''`,
      [id,String(req.hd.id),req.hd.email,name(fullName),whatsapp,plan,prices.get(plan),await image(receipt,1600),ref(req),revision]);
    if (!saved.affectedRows) return res.sendStatus(409);
    res.status(201).json({id});
  });

  api.use('/admin',(req,res,next) => {
    if (!['owner','admin'].includes(req.hd?.role)) return res.sendStatus(403);
    req.adminId = String(req.hd.id);
    next();
  });
  async function profile(req,res) {
    const [row] = await query('SELECT referral,recipient,whatsapp,qr,avatar FROM hd_profiles WHERE admin_id=?',[req.adminId]);
    if (!row) return res.sendStatus(404);
    res.json({...row,name:req.hd.name,role:req.hd.role,qr:dataURL(row.qr),avatar:dataURL(row.avatar)});
  }
  api.get('/admin/profile', async (req,res) => {
    await query('INSERT INTO hd_profiles (admin_id,referral) VALUES (?,?) ON DUPLICATE KEY UPDATE admin_id=admin_id',
      [req.adminId,randomBytes(16).toString('hex')]);
    return profile(req,res);
  });
  api.post('/admin/profile',parse,async (req,res) => {
    const {recipient,whatsapp,qr} = req.body;
    if (typeof whatsapp !== 'string' || !phone.test(whatsapp)) invalid();
    await query('UPDATE hd_profiles SET recipient=?,whatsapp=?,qr=COALESCE(?,qr),revision=revision+1 WHERE admin_id=?',
      [name(recipient),whatsapp,qr == null ? null : await image(qr,1200),req.adminId]);
    return profile(req,res);
  });
  api.post('/admin/avatar',parse,async (req,res) => {
    const {avatar} = req.body;
    await query('UPDATE hd_profiles SET avatar=? WHERE admin_id=?',
      [avatar === null ? null : await image(avatar,512),req.adminId]);
    return profile(req,res);
  });
  api.get('/admin/requests',async (req,res) => {
    const owner = req.hd.role === 'owner';
    const offset = Number(req.query.offset ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0) invalid();
    const rows = await query(`SELECT id,admin_id,email,full_name,whatsapp,package_id,amount_sen,recipient,status,created_at
      FROM hd_requests ${owner?'':'WHERE admin_id=?'} ORDER BY created_at DESC,id LIMIT 51 OFFSET ${offset}`,
      owner?[]:[req.adminId]);
    const result = {rows:rows.slice(0,50),more:rows.length>50};
    if (owner) {
      const [sum] = await query("SELECT COALESCE(SUM(amount_sen),0) AS revenue FROM hd_requests WHERE status='activated'");
      result.revenue = Number(sum.revenue);
    }
    res.json(result);
  });
  api.get('/admin/requests/:id/receipt',async (req,res) => {
    const [row] = await query('SELECT receipt FROM hd_requests WHERE id=? AND (admin_id=? OR ?=1)',
      [req.params.id,req.adminId,Number(req.hd.role==='owner')]);
    if (!row) return res.sendStatus(404);
    res.type('image/jpeg').send(row.receipt);
  });
  // WhatsApp administration data lives in the bot database. The website asks
  // the bot's signed admin API and returns its answer unchanged.
  const wsAdmin = async (req,res) => {
    if (req.hd?.role !== 'owner') return res.sendStatus(403);
    if (!adminBridge?.enabled) return res.sendStatus(503);
    try {
      // The query string is part of the signed target, so forward it unchanged.
      const target = req.originalUrl.replace(/^\/api\/hd/, '').replace('/admin/ws', '/admin');
      res.json(await adminBridge.call('GET', target, undefined));
    } catch (error) {
      if (!error.status) req.log?.error(error);
      res.sendStatus([403,404,400].includes(error.status) ? error.status : 502);
    }
  };
  const wsAdminAction = async (req,res) => {
    if (req.hd?.role !== 'owner') return res.sendStatus(403);
    if (!adminBridge?.enabled) return res.sendStatus(503);
    try {
      const target = req.originalUrl.replace(/^\/api\/hd/, '').replace('/admin/ws', '/admin');
      res.json(await adminBridge.call('POST', target, req.body || {}));
    } catch (error) {
      if (!error.status) req.log?.error(error);
      res.sendStatus([403,404,400].includes(error.status) ? error.status : 502);
    }
  };
  api.get('/admin/ws/overview',wsAdmin);
  api.get('/admin/ws/users',wsAdmin);
  api.get('/admin/ws/users/:lid',wsAdmin);
  api.get('/admin/ws/jobs',wsAdmin);
  api.get('/admin/ws/activity',wsAdmin);
  api.post('/admin/ws/users/:lid/package',parse,wsAdminAction);
  api.post('/admin/ws/users/:lid/reset-trial',parse,wsAdminAction);
  api.post('/admin/ws/users/:lid/revoke',parse,wsAdminAction);
  api.use((err,req,res,next) => {
    if (res.headersSent) return next(err);
    if (!err.status) req.log?.error(err);
    res.sendStatus([400,413].includes(err.status) ? err.status : 500);
  });
  app.use('/api/hd',api);
}
