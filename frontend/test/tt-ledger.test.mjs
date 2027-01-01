import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import mysql from 'mysql2/promise';
import {validateLedgerProjection} from '../server/local-ledger.mjs';
import {createTtLedger, TT_TRIAL_LIMIT, TT_TRIAL_WINDOW_MS, TT_MONTHLY_DAYS} from '../server/tt-ledger.mjs';

const host = process.env.HD_TEST_HOST;
const connection = host ? {
  host,
  port: Number(process.env.HD_TEST_PORT || 3306),
  user: process.env.HD_TEST_USER || 'root',
  password: process.env.HD_TEST_PASSWORD || '',
  allowPublicKeyRetrieval: process.env.HD_TEST_ALLOW_PUBLIC_KEY !== 'false',
} : (process.env.HD_TEST_SOCKET ? {socketPath: process.env.HD_TEST_SOCKET, user: 'root'} : null);

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

test('the TT ledger grants, spends and recovers the trial', {skip: !connection}, async t => {
  const database = 'tt_ledger_' + randomUUID().replaceAll('-', '');
  const admin = await mysql.createConnection(connection);
  await admin.query('CREATE DATABASE ' + database);
  const pool = mysql.createPool({...connection, database, multipleStatements: true});
  t.after(async () => {
    await pool.end();
    await admin.query('DROP DATABASE ' + database);
    await admin.end();
  });
  await pool.query(await readFile(new URL('../../reviews/004-tt-accounts.sql', import.meta.url), 'utf8'));

  const customer = 'google:' + randomUUID();
  const start = Date.parse('2026-12-20T10:00:00Z');
  let at = start;
  const ledger = createTtLedger({clock: () => at});
  // The real settlement runs on one connection inside one transaction.
  const session = await pool.getConnection();
  t.after(() => session.release());

  // First contact provisions the trial, exactly like the WhatsApp bot does.
  const fresh = await ledger.usage(pool, customer);
  assert.deepEqual(fresh, {plan: 'trial', remaining: 3, resetAt: null});
  assert.deepEqual(validateLedgerProjection(fresh), fresh);

  const spend = async id => ledger.recordSuccess(session, {
    userId: customer, id, plan: 'trial', now: at,
  });

  // The first video spends a credit and starts the 24 hour window.
  const first = randomUUID();
  assert.equal(await spend(first), true);
  const afterFirst = await ledger.usage(pool, customer);
  assert.equal(afterFirst.remaining, 2);
  assert.equal(afterFirst.resetAt, start + TT_TRIAL_WINDOW_MS);
  assert.deepEqual(validateLedgerProjection(afterFirst), afterFirst);

  // The same video can never be debited twice.
  assert.equal(await spend(first), false);
  assert.equal((await ledger.usage(pool, customer)).remaining, 2);

  // Two more videos use the last credits of the window.
  at = start + HOUR;
  assert.equal(await spend(randomUUID()), true);
  at = start + 2 * HOUR;
  assert.equal(await spend(randomUUID()), true);
  const exhausted = await ledger.usage(pool, customer);
  assert.equal(exhausted.remaining, 0);
  assert.equal(exhausted.resetAt, start + TT_TRIAL_WINDOW_MS);

  // A fourth video in the window is refused, so the quota cannot be spent.
  assert.equal(await spend(randomUUID()), false);
  assert.equal((await ledger.usage(pool, customer)).remaining, 0);

  // The window rolls: the credit of the first video frees up after 24 hours.
  at = start + TT_TRIAL_WINDOW_MS + 1000;
  const recovered = await ledger.usage(pool, customer);
  assert.equal(recovered.remaining, 1);
  assert.equal(recovered.resetAt, start + HOUR + TT_TRIAL_WINDOW_MS);
  assert.ok(recovered.resetAt > at, 'the next credit has to free up in the future');
  assert.deepEqual(validateLedgerProjection(recovered), recovered);

  // The account counts every successful video.
  const [[row]] = await pool.query('SELECT processed FROM tt_accounts WHERE customer_id=?', [customer]);
  assert.equal(Number(row.processed), 3);
});

test('the TT ledger plans and rejects bad input', {skip: !connection}, async t => {
  const database = 'tt_ledger_' + randomUUID().replaceAll('-', '');
  const admin = await mysql.createConnection(connection);
  await admin.query('CREATE DATABASE ' + database);
  const pool = mysql.createPool({...connection, database, multipleStatements: true});
  t.after(async () => {
    await pool.end();
    await admin.query('DROP DATABASE ' + database);
    await admin.end();
  });
  await pool.query(await readFile(new URL('../../reviews/004-tt-accounts.sql', import.meta.url), 'utf8'));

  const customer = 'google:' + randomUUID();
  const at = Date.parse('2026-12-20T10:00:00Z');
  const ledger = createTtLedger({clock: () => at});

  // A paid plan is only ever set by an explicit activation.
  const monthly = await ledger.activatePlan(pool, {customerId: customer, plan: 'monthly', now: at});
  assert.equal(monthly.plan, 'monthly');
  assert.equal(monthly.expiresAt, at + TT_MONTHLY_DAYS * DAY);
  const projection = await ledger.usage(pool, customer);
  assert.deepEqual(projection, {plan: 'monthly', processed: 0, expiresAt: at + TT_MONTHLY_DAYS * DAY});
  assert.deepEqual(validateLedgerProjection(projection), projection);

  // A renewal adds to the time that is left, like the WhatsApp packages do.
  const renewed = await ledger.activatePlan(pool, {customerId: customer, plan: 'monthly', now: at + DAY});
  assert.equal(renewed.expiresAt, at + 2 * TT_MONTHLY_DAYS * DAY);

  const lifetime = await ledger.activatePlan(pool, {customerId: customer, plan: 'lifetime', now: at});
  assert.equal(lifetime.expiresAt, null);
  const lifetimeProjection = await ledger.usage(pool, customer);
  assert.deepEqual(lifetimeProjection, {plan: 'lifetime', processed: 0});
  assert.deepEqual(validateLedgerProjection(lifetimeProjection), lifetimeProjection);

  // A settlement that names another plan is refused.
  assert.equal(await ledger.recordSuccess(pool, {
    userId: customer, id: randomUUID(), plan: 'monthly', now: at,
  }), false);

  // Bad input never reaches the database.
  await assert.rejects(ledger.usage(pool, ''), /Invalid customer identity/);
  await assert.rejects(ledger.usage(pool, 'x'.repeat(129)), /Invalid customer identity/);
  await assert.rejects(ledger.activatePlan(pool, {customerId: customer, plan: 'weekly', now: at}), /Invalid plan/);
  assert.equal(await ledger.recordSuccess(pool, {
    userId: customer, id: 'not-a-uuid', plan: 'lifetime', now: at,
  }), false);
  assert.equal(await ledger.recordSuccess(pool, {
    userId: customer, id: randomUUID(), plan: 'weekly', now: at,
  }), false);

  // A missing account has no entitlement. The read never invents one.
  const other = createTtLedger({clock: () => at});
  const [[missing]] = await pool.query('SELECT COUNT(*) AS count FROM tt_accounts WHERE customer_id=?', ['google:absent']);
  assert.equal(Number(missing.count), 0);
  assert.equal(await other.loadEntitlement(pool, 'google:absent'), null);
});
