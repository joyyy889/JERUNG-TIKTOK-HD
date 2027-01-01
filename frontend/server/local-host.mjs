import {isAbsolute} from 'node:path';
import {bindAuthoritativeLedger} from './local-ledger.mjs';
import {createLocalSessionAdapter} from './local-sessions.mjs';
import {createLocalMonitor} from './local-monitor.mjs';
import {createWsMonitorStream} from './ws-monitor-sse.mjs';

// No configuration or DB migration is performed here. Keep the flag off until
// Shash verifies the authoritative host and approves a staging activation.
export async function prepareLocalHost({env,pool,oauthReady,importLedger=path=>import(path)}) {
  if(env.HD_LOCAL_PROCESSING!=='1')return null;
  if(!oauthReady||!env.HD_LOCAL_LEDGER_MODULE||!env.HD_LOCAL_SESSION_SECRET)
    throw Error('Local processing requires Google auth, ledger module and session secret');
  if(!isAbsolute(env.HD_LOCAL_LEDGER_MODULE))
    throw Error('HD_LOCAL_LEDGER_MODULE must be an absolute server-only filesystem path');
  const ledger=bindAuthoritativeLedger(await importLedger(env.HD_LOCAL_LEDGER_MODULE),pool);
  const monitor=createLocalMonitor({pool,onChange:()=>stream.publish()});
  const stream=createWsMonitorStream(monitor);
  const local=createLocalSessionAdapter({pool,loadEntitlement:ledger.loadEntitlement,
    recordSuccess:ledger.recordSuccess,secret:env.HD_LOCAL_SESSION_SECRET,
    leaseMs:env.HD_LOCAL_LEASE_MS?Number(env.HD_LOCAL_LEASE_MS):undefined,
    onTransition:monitor.requestRefresh});
  await pool.query('SELECT 1 FROM hd_local_locks LIMIT 1');
  await pool.query('SELECT 1 FROM hd_local_jobs LIMIT 1');
  monitor.start();
  return {options:{usage:ledger.usage,authorizeLocal:local.authorize,settleLocal:local.settle},
    monitor,stream,close(){monitor.close();stream.close()}};
}
