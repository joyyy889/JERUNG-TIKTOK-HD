// Authoritative entitlement ledger for the TikTok (TT) customers.
//
// The WhatsApp ledger lives in the bot database. TikTok customers are Google
// identities on this site and their quota has to be debited inside the same
// MySQL transaction that records the local session, so the authoritative
// store lives here.
//
// Rules:
//   - The trial grants 3 successful videos in a rolling 24 hour window. The
//     window is measured from the success timestamps, so a customer can never
//     spend more than 3 credits in any 24 hour period.
//   - A monthly account runs for 30 days from activation and a lifetime
//     account never expires. Neither has a video count limit.
//   - Every successful video is written to tt_jobs exactly once. The primary
//     key is the idempotency guard, so a replayed settlement cannot debit the
//     same video twice.
//   - A plan is never derived from a payment receipt. Paid plans are only
//     set by an explicit activation.
//
// This module satisfies the Phase 3 contract in local-ledger.mjs: usage(),
// loadEntitlement() and recordSuccess().

export const TT_TRIAL_LIMIT = 3;
export const TT_TRIAL_WINDOW_MS = 24 * 60 * 60 * 1000;
export const TT_MONTHLY_DAYS = 30;
export const TT_PLANS = Object.freeze(['trial', 'monthly', 'lifetime']);

// The identity is the Google subject. It must fit the site wide key length,
// and it is never truncated: two different accounts must never collide.
const MAX_CUSTOMER_ID = 128;
const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const count = value => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : 0;
};

function customerKey(userId) {
  if (typeof userId !== 'string' || userId.length === 0 || userId.length > MAX_CUSTOMER_ID) {
    throw Error('Invalid customer identity');
  }
  return userId;
}

export function createTtLedger({clock = Date.now} = {}) {
  const now = () => clock();

  // First verified contact provisions the trial account, exactly like the
  // WhatsApp bot provisions a trial user on the first message. The account
  // is the trial; no plan is ever granted from a payment receipt.
  async function ensureAccount(db, customerId, at) {
    await db.execute(
      `INSERT INTO tt_accounts (customer_id, plan, processed, expires_at, created_at, updated_at)
       VALUES (?, 'trial', 0, NULL, ?, ?)
       ON DUPLICATE KEY UPDATE customer_id = customer_id`,
      [customerId, at, at],
    );
  }

  // The trial window counts the successes of the last 24 hours. The next
  // credit frees up when the oldest counted success ages out.
  async function trialWindow(db, customerId, at) {
    const [[row]] = await db.execute(
      `SELECT COUNT(*) AS used, MIN(processed_at) AS oldest
       FROM tt_jobs WHERE customer_id = ? AND processed_at > ?`,
      [customerId, at - TT_TRIAL_WINDOW_MS],
    );
    const used = count(row?.used);
    const remaining = Math.max(0, TT_TRIAL_LIMIT - used);
    const oldest = Number(row?.oldest);
    const resetAt = remaining < TT_TRIAL_LIMIT && Number.isSafeInteger(oldest) && oldest > 0
      ? oldest + TT_TRIAL_WINDOW_MS
      : null;
    return {plan: 'trial', remaining, resetAt};
  }

  async function project(db, customerId, at) {
    const [[row]] = await db.execute(
      'SELECT plan, processed, expires_at FROM tt_accounts WHERE customer_id = ?',
      [customerId],
    );
    if (!row) return null;
    if (row.plan === 'trial') return trialWindow(db, customerId, at);
    if (row.plan === 'monthly') {
      return {plan: 'monthly', processed: count(row.processed), expiresAt: Number(row.expires_at)};
    }
    return {plan: 'lifetime', processed: count(row.processed)};
  }

  // Reads the authoritative account. First verified contact provisions the
  // trial, exactly like the WhatsApp bot provisions a trial user on the
  // first message. The account is the trial; no plan is ever granted from a
  // payment receipt.
  async function usage(pool, userId) {
    const customerId = customerKey(userId);
    const at = now();
    await ensureAccount(pool, customerId, at);
    return project(pool, customerId, at);
  }

  // Reads the authoritative account under the caller's transaction. A missing
  // account returns null instead of an invented projection.
  async function loadEntitlement(connection, userId) {
    const customerId = customerKey(userId);
    const at = now();
    // The caller already holds the per account lock. Locking the account row
    // keeps the read and the debit on the same row.
    await connection.execute(
      'SELECT customer_id FROM tt_accounts WHERE customer_id = ? FOR UPDATE',
      [customerId],
    );
    return project(connection, customerId, at);
  }

  // Debit one successful video. Runs inside the caller's transaction, so a
  // failure here rolls the session transition back with it. Returning false
  // rejects the settlement.
  async function recordSuccess(connection, {userId, id, plan, now: at}) {
    const customerId = customerKey(userId);
    if (typeof id !== 'string' || !JOB_ID.test(id)) return false;
    if (!TT_PLANS.includes(plan)) return false;
    const [[row]] = await connection.execute(
      'SELECT plan FROM tt_accounts WHERE customer_id = ? FOR UPDATE',
      [customerId],
    );
    if (!row || row.plan !== plan) return false;
    if (plan === 'trial') {
      const [[window]] = await connection.execute(
        'SELECT COUNT(*) AS used FROM tt_jobs WHERE customer_id = ? AND processed_at > ?',
        [customerId, at - TT_TRIAL_WINDOW_MS],
      );
      if (count(window?.used) >= TT_TRIAL_LIMIT) return false;
    }
    try {
      await connection.execute(
        'INSERT INTO tt_jobs (customer_id, job_id, plan, processed_at) VALUES (?, ?, ?, ?)',
        [customerId, id, plan, at],
      );
    } catch (error) {
      // The video was already debited under this job id.
      if (error?.code === 'ER_DUP_ENTRY') return false;
      throw error;
    }
    await connection.execute(
      'UPDATE tt_accounts SET processed = processed + 1, updated_at = ? WHERE customer_id = ?',
      [at, customerId],
    );
    return true;
  }

  // Set a paid plan. This is the only way a plan other than the trial is
  // granted; it is never derived from a payment receipt.
  async function activatePlan(connection, {customerId, plan, now: at}) {
    const key = customerKey(customerId);
    if (!['monthly', 'lifetime'].includes(plan)) throw Error('Invalid plan');
    const moment = Number.isSafeInteger(at) && at > 0 ? at : now();
    await ensureAccount(connection, key, moment);
    if (plan === 'lifetime') {
      await connection.execute(
        `UPDATE tt_accounts SET plan = 'lifetime', expires_at = NULL, updated_at = ?
         WHERE customer_id = ?`,
        [moment, key],
      );
      return {plan: 'lifetime', expiresAt: null};
    }
    // A renewal adds to the remaining time, like the WhatsApp packages do.
    const [[row]] = await connection.execute(
      'SELECT expires_at FROM tt_accounts WHERE customer_id = ? FOR UPDATE',
      [key],
    );
    const current = Number(row?.expires_at);
    const base = Number.isSafeInteger(current) && current > moment ? current : moment;
    const expiresAt = base + TT_MONTHLY_DAYS * 24 * 60 * 60 * 1000;
    await connection.execute(
      `UPDATE tt_accounts SET plan = 'monthly', expires_at = ?, updated_at = ? WHERE customer_id = ?`,
      [expiresAt, moment, key],
    );
    return {plan: 'monthly', expiresAt};
  }

  return {usage, loadEntitlement, recordSuccess, activatePlan};
}

const ledger = createTtLedger();

// The contract module is imported by path, so the three hooks are exported
// as plain functions.
export const usage = ledger.usage;
export const loadEntitlement = ledger.loadEntitlement;
export const recordSuccess = ledger.recordSuccess;
export const activatePlan = ledger.activatePlan;
