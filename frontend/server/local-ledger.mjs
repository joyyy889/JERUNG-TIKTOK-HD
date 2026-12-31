// Contract for Shash's existing authoritative ledger. This module deliberately
// has no SQL for subscriptions, payment-derived entitlement, or default plans.
export function validateLedgerProjection(account) {
  if (account === null) return null;
  if (!account || typeof account !== 'object') throw Error('Invalid ledger account projection');
  const {plan,remaining,resetAt,processed,expiresAt}=account;
  if (plan==='trial' && Number.isInteger(remaining) && remaining>=0 && remaining<=3 &&
      (Number.isSafeInteger(resetAt) && resetAt>0 || remaining===3 && resetAt==null))
    return {plan,remaining,resetAt:resetAt??null};
  if (plan==='monthly' && Number.isSafeInteger(processed) && processed>=0 &&
      Number.isSafeInteger(expiresAt) && expiresAt>0)
    return {plan,processed,expiresAt};
  if (plan==='lifetime' && Number.isSafeInteger(processed) && processed>=0)
    return {plan,processed};
  throw Error('Invalid ledger account projection');
}

export function bindAuthoritativeLedger(ledger,pool) {
  if (!ledger || !['usage','loadEntitlement','recordSuccess'].every(k=>typeof ledger[k]==='function'))
    throw Error('Incomplete authoritative local ledger adapter');
  return {
    usage:async userId=>validateLedgerProjection(await ledger.usage(pool,userId)),
    loadEntitlement:async (connection,userId)=>validateLedgerProjection(await ledger.loadEntitlement(connection,userId)),
    async recordSuccess(connection,job) {
      // Same connection as the reservation/settlement transaction. Host must
      // throw if it cannot atomically debit its existing source of truth.
      if (await ledger.recordSuccess(connection,job)===false) throw Error('Ledger rejected settlement');
    }
  };
}
