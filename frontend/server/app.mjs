import {randomBytes} from 'node:crypto';
import {isIP} from 'node:net';
import {fileURLToPath} from 'node:url';
import express from 'express';
import session from 'express-session';
import mysqlSession from 'express-mysql-session';
import {rateLimit} from 'express-rate-limit';
import {OAuth2Client} from 'google-auth-library';
import mysql from 'mysql2/promise';
import {mountHD} from './routes.mjs';
import {createLocalSessionAdapter} from './local-sessions.mjs';
import {createWsMonitor} from './ws-monitor.mjs';
import {createWsMonitorStream} from './ws-monitor-sse.mjs';
import {mountSmartReviews,readySecret} from './smart-review.mjs';
import {createAdminBridge} from './admin-bridge.mjs';
import {mountAdminReviews} from './admin-reviews.mjs';
import {securityHeadersMiddleware} from './security-headers.mjs';

const origin = new URL(process.env.PUBLIC_ORIGIN);
if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/') {
  throw new Error('PUBLIC_ORIGIN must be an HTTPS origin');
}
const socketPath = process.env.HD_DATABASE_SOCKET;
const database = {
  user: process.env.HD_DATABASE_USER,
  password: process.env.HD_DATABASE_PASSWORD,
  database: process.env.HD_DATABASE_NAME,
  ...(socketPath ? {socketPath} : {
    host: process.env.HD_DATABASE_HOST,
    port: Number(process.env.HD_DATABASE_PORT || 3306),
  }),
};
for (const [key, value] of Object.entries(database)) {
  if (!value) throw new Error(`Missing database setting: HD_DATABASE_${key.toUpperCase()}`);
}
const pool = mysql.createPool({...database, connectionLimit: 5});
await pool.query('SELECT 1 FROM hd_profiles LIMIT 1');
await pool.query('SELECT 1 FROM sessions LIMIT 1');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(securityHeadersMiddleware);
app.get('/healthz', async (_req, res) => {
  await pool.query('SELECT 1');
  res.type('text/plain').send('ok');
});

const clientId = process.env.GOOGLE_CLIENT_ID;
const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
const ownerEmail = process.env.OWNER_EMAIL;
const sessionSecret = process.env.SESSION_SECRET;
const owner = ownerEmail?.trim().toLowerCase();
const cookieName = '__Host-jerung-session';
const oauthReady = Boolean(clientId && clientSecret && owner && sessionSecret?.length >= 32 &&
  !isIP(origin.hostname.replace(/^\[|\]$/g, '')));

// Public aggregate endpoint is before session middleware: no session DB lookup
// even for signed-in viewers. Match the existing public-origin HTTPS guard.
const wsMonitor = createWsMonitor({
  secret: process.env.WS_MONITOR_ENABLED === 'false' ? undefined : process.env.REVIEW_BRIDGE_SECRET
});
const wsStream=createWsMonitorStream(wsMonitor);
app.get('/api/hd/monitor/ws/events',(req,res)=>{
  if(oauthReady&&(req.get('host')!==origin.host||!req.secure))return res.sendStatus(403);
  if(!wsMonitor.enabled)return res.sendStatus(503);
  wsStream.open(req,res);
});
// Fallback uses the identical in-RAM public snapshot, also without sessions.
app.get('/api/hd/monitor/ws',(req,res)=>{
  res.set('Cache-Control','private, no-store');
  if(oauthReady&&(req.get('host')!==origin.host||!req.secure))return res.sendStatus(403);
  const data=wsMonitor.read();
  if(!data)return res.sendStatus(503);
  res.json(data);
});

function identity(req) {
  const user = req.session?.user;
  if (!user) return null;
  const googleManagesEmail = user.email.endsWith('@gmail.com') || Boolean(user.hostedDomain);
  return {...user, provider:'google', emailVerified:true,
    role: googleManagesEmail && user.email === owner ? 'owner' : 'customer'};
}

function sameOrigin(req) {
  const source = req.get('origin');
  if (source) return source === origin.origin;
  return req.get('sec-fetch-site') === 'same-origin';
}

function save(req) {
  return new Promise((resolve, reject) => req.session.save(error => error ? reject(error) : resolve()));
}
function regenerate(req) {
  return new Promise((resolve, reject) => req.session.regenerate(error => error ? reject(error) : resolve()));
}
function returnPath(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//')) return '/';
  try {
    const url = new URL(raw, origin);
    if (url.origin !== origin.origin || !['/', '/joyniky/'].includes(url.pathname)) return '/';
    return url.pathname + url.search;
  } catch {
    return '/';
  }
}

const limit = (limit, windowMs) => rateLimit({limit, windowMs, standardHeaders:'draft-7', legacyHeaders:false});
app.use('/auth', (_req,res,next) => {
  res.set({'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer'});
  if (!oauthReady) return res.status(503).send('Google sign-in is awaiting a hostname and configuration.');
  next();
});
if (oauthReady) {
  app.use((req,res,next) => {
    if (req.get('host') !== origin.host || !req.secure) {
      return res.redirect(303, origin.origin + returnPath(req.originalUrl));
    }
    next();
  });
  const store = new (mysqlSession(session))({createDatabaseTable:false, endConnectionOnClose:false},pool);
  app.use(session({
    name:cookieName, secret:sessionSecret, store, resave:false, saveUninitialized:false,
    cookie:{path:'/', httpOnly:true, secure:true, sameSite:'lax', maxAge:8*60*60*1000},
  }));
  const redirectUri = new URL('/auth/google/callback', origin).href;
  const google = new OAuth2Client(clientId, clientSecret, redirectUri);
  app.use('/auth/google', limit(20, 15*60*1000));
  app.get('/auth/google', async (req,res) => {
    const {codeVerifier, codeChallenge} = await google.generateCodeVerifierAsync();
    const state = randomBytes(32).toString('base64url');
    const nonce = randomBytes(32).toString('base64url');
    req.session.oauth = {state,nonce,codeVerifier,returnTo:returnPath(req.query.returnTo),started:Date.now()};
    await save(req);
    res.redirect(google.generateAuthUrl({scope:['openid','email','profile'],state,nonce,
      code_challenge:codeChallenge,code_challenge_method:'S256',prompt:'select_account'}));
  });
  app.get('/auth/google/callback', async (req,res) => {
    const pending = req.session.oauth;
    if (!pending || req.query.state !== pending.state || Date.now() - pending.started > 10*60*1000) {
      return res.sendStatus(400);
    }
    delete req.session.oauth;
    await save(req);
    if (typeof req.query.code !== 'string') return res.status(401).send('Google sign-in was not completed.');
    let user;
    try {
      const {tokens} = await google.getToken({code:req.query.code,codeVerifier:pending.codeVerifier,redirect_uri:redirectUri});
      const ticket = await google.verifyIdToken({idToken:tokens.id_token,audience:clientId});
      user = ticket.getPayload();
    } catch {
      return res.status(401).send('Google sign-in could not be verified.');
    }
    if (user?.nonce !== pending.nonce || !user.sub || !user.email || user.email_verified !== true) {
      return res.sendStatus(401);
    }
    await regenerate(req);
    req.session.user = {id:'google:'+user.sub,email:user.email.toLowerCase(),name:user.name || user.email,
      hostedDomain:user.hd};
    await save(req);
    res.redirect(303,pending.returnTo);
  });
  app.post('/auth/logout', async (req,res) => {
    if (!sameOrigin(req)) return res.sendStatus(403);
    await new Promise((resolve,reject) => req.session.destroy(error => error ? reject(error) : resolve()));
    res.clearCookie(cookieName,{path:'/',secure:true,httpOnly:true,sameSite:'lax'});
    res.redirect(303,'/');
  });
}

// Owner-only review moderation for the admin console.
if (oauthReady) mountAdminReviews(app, {pool, publicOrigin: origin.origin, authenticate: identity});
app.get(['/joyniky','/joyniky/','/joyniky/index.html'], (req,res) => {
  res.set({'Cache-Control':'no-store','X-Robots-Tag':'noindex'});
  if (!oauthReady) return res.status(503).send('The admin page is locked until Google sign-in is configured.');
  if (!req.session.user) return res.redirect('/auth/google?returnTo=%2Fjoyniky%2F');
  if (identity(req)?.role !== 'owner') return res.sendStatus(403);
  if (req.path !== '/joyniky/') return res.redirect('/joyniky/');
  res.sendFile(fileURLToPath(new URL('../admin/index.html', import.meta.url)));
});
app.use('/api/hd/checker', limit(30, 60*1000));
// Keep the v1 route for rolling deployments. A separate bounded rate limit
// accommodates coalesced v2 events from both bot roles on a shared IP.
function receiveMonitor(version){
  return (req,res)=>{
    res.set('Cache-Control','no-store');
    const status=wsMonitor.accept({role:req.get('x-monitor-role'),time:req.get('x-monitor-time'),
      mac:req.get('x-monitor-signature'),raw:req.body,version});
    if(status===204)wsStream.publish();
    res.sendStatus(status);
  };
}
app.post('/api/ws/monitor/snapshot', limit(60, 60*1000), express.raw({type:'application/json',limit:'1kb'}), receiveMonitor(1));
app.post('/api/ws/monitor/snapshot/v2', limit(600, 60*1000), express.raw({type:'application/json',limit:'1kb'}), receiveMonitor(2));

// Deployment remains off by default. Shash supplies a trusted local module
// implementing the EXISTING subscription ledger, never a fabricated one.
let localOptions={};
if(process.env.HD_LOCAL_PROCESSING==='1'){
 if(!oauthReady||!process.env.HD_LOCAL_LEDGER_MODULE||!process.env.HD_LOCAL_SESSION_SECRET)throw Error('Local processing requires Google auth, ledger module and session secret');
 const ledger=await import(process.env.HD_LOCAL_LEDGER_MODULE);
 if(typeof ledger.usage!=='function'||typeof ledger.loadEntitlement!=='function'||typeof ledger.recordSuccess!=='function')throw Error('Incomplete authoritative local ledger adapter');
 await pool.query('SELECT 1 FROM hd_local_locks LIMIT 1');await pool.query('SELECT 1 FROM hd_local_jobs LIMIT 1');
 const local=createLocalSessionAdapter({pool,loadEntitlement:ledger.loadEntitlement,recordSuccess:ledger.recordSuccess,secret:process.env.HD_LOCAL_SESSION_SECRET,leaseMs:process.env.HD_LOCAL_LEASE_MS?Number(process.env.HD_LOCAL_LEASE_MS):undefined});
 localOptions={usage:id=>ledger.usage(pool,id),authorizeLocal:local.authorize,settleLocal:local.settle};
 app.use('/api/hd/local-authorize',limit(20,60*1000));
 app.use('/api/hd/local-settle',limit(40,60*1000));
}
// The bot owns the WhatsApp ledger. The website asks its signed admin API
// instead of reading the bot database.
const adminBridge = createAdminBridge({
  secret:process.env.ADMIN_API_SECRET,
  baseUrl:process.env.ADMIN_API_URL,
});
mountHD(app,{pool,publicOrigin:origin.origin,authenticate:identity,...localOptions,
  defaultReferral:process.env.DEFAULT_PAYMENT_REFERRAL,googleLogin:oauthReady ? '/auth/google' : null,
  monitor:service => service === 'ws' ? wsMonitor.read() : null,
  adminBridge});
// Optional bridge: check the migration without blocking the rest of the site.
if (readySecret(process.env.REVIEW_BRIDGE_SECRET)) {
  try {
    for (const table of ['review_subjects','review_tokens','reviews','ws_review_callbacks','ws_review_nonces'])
      await pool.query('SELECT 1 FROM '+table+' LIMIT 1');
    // An additive migration must not take existing reviews offline.
    let rewardsEnabled=false;
    try {
      await pool.query('SELECT lid, acknowledged_at FROM ws_review_rewards LIMIT 1');
      rewardsEnabled=true;
    } catch { console.error('WS review rewards disabled: apply reviews/003-ws-review-rewards.sql and grants'); }
    mountSmartReviews(app,{pool,publicOrigin:origin.origin,secret:process.env.REVIEW_BRIDGE_SECRET,rewardsEnabled});
  } catch { console.error('WS review bridge disabled: review schema migration required'); }
}
app.use(['/api','/auth'], (_req,res) => res.sendStatus(404));
app.use(express.static(fileURLToPath(new URL('../site/', import.meta.url)),{dotfiles:'deny'}));
app.use((_req,res) => res.sendStatus(404));
app.use((err,_req,res,next) => {
  if (res.headersSent) return next(err);
  console.error('Request failed:', err.code || err.name);
  res.sendStatus(500);
});
app.listen(Number(process.env.PORT || 8080),'0.0.0.0');

