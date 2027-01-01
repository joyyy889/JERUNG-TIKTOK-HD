# Phase 3 — independent integration (flag off)

This PR builds on Phase 2 in main. It changes no media formula, package policy,
production configuration, customer records, or deployment gates. No migration
or staging/production deployment is triggered by this PR. The existing
`HD_LOCAL_PROCESSING=0` Docker default and TikTok maintenance mode are retained.

## Code included

- Reuse the existing local-session tables and per-account InnoDB lock. Check
  request shape/size/identity before acquiring a connection; re-check the
  authoritative entitlement inside the transaction even on authorization
  replay. One live lease per account, bounded expiry, current quota and package
  restrictions; settlement atomically debits the existing ledger on success
  only. A cancellation, failure, expiry, or debit error cannot charge quota.
  Same terminal replay returns the prior outcome; conflicting terminal states
  are rejected (a cancellation after a committed success cannot refund that
  success). An ambiguous authorization retries once with the same UUID;
  ambiguous successful settlement retains the locally validated result and
  retries the original UUID, not an additional video.
- `local-ledger.mjs` defines and validates the host's authoritative account
  projection. It never derives a plan from payment receipts, supplies free
  entitlement, creates a subscriptions table, or writes an independent quota.
  A missing account must explicitly return null; malformed data fails closed.
- `local-host.mjs` initializes the host only for the exact opt-in flag. It
  requires configured OAuth, trusted absolute server-only ES module, session
  secret, valid lease duration, and the existing migrated tables. Flag-off
  requires no adapter imports or local schema queries. Missing configuration
  when enabled is an activation error, not a server-side video fallback.
- Local TT monitor reuses existing SSE/fallback infrastructure. It counts
  **unexpired authorized sessions**, not verified browser worker activity,
  and **committed local successes** only, using the existing session rows.
  Daily boundary is Malaysia time (UTC+8); no legacy/server totals are
  invented or merged. Health means a configured local host and recent
  snapshot, not a guarantee of device capability or upstream ledger health.
  A 250ms coalesced post-commit refresh and 15s reconciliation share one
  in-memory snapshot; expired leases stop counting even if the underlying
  row has not yet been marked expired by a later account transaction.
  Unknown/stale DB data returns unavailable rather than fake zero. SSE uses
  one connection per viewer, heartbeat, bounded slow-client handling and
  cached 15s polling fallback; the public route exposes only aggregates.
  Existing WS monitor, legacy TT polling contract and ocean layout remain.
- `frontend/server/local-sessions-monitor.sql` adds two repeat-safe monitor
  indexes after `local-sessions.sql`. Neither is auto-applied. Use existing
  CI MySQL service for migrations/transaction tests; browser regression uses
  local HTTP and deterministic test-only fixtures, not production accounts.

## Shash handoff — blocking before any staging activation

- [ ] Identify **authoritative** existing subscription and usage storage, its
  account key, plan values, expiration logic, trial first-success 24h reset,
  used-count policy, and shared concurrency/debit semantics. Map verified
  Google `google:<sub>` identities without creating or overwriting customers.
  Do not use `hd_requests` payment status as entitlement.
- [ ] Supply one vetted server-only ES module at an **absolute path** (e.g.
  `/app/jerung-ledger.mjs`, mounted or shipped in a trusted private artifact;
  never under the public site directory), exporting:
  - `usage(pool,userId)`: null for no account, or
    `{plan:'trial',remaining:0..3,resetAt}`,
    `{plan:'monthly',processed,expiresAt}`,
    `{plan:'lifetime',processed}`.
    Counts are nonnegative integers, epochs are milliseconds (trial resetAt
    may be null only before the first success, when remaining=3).
  - `loadEntitlement(connection,userId)`: identical projection under the
    supplied transaction, with appropriate existing account row lock
    (`SELECT ... FOR UPDATE`), no stale cache. Include current restrictions,
    revocation, expiration and quota policy.
  - `recordSuccess(connection,{userId,id,plan,now})`: update only the
    authoritative existing account and usage rows **inside the same supplied
    MySQL transaction**, exactly once with the session terminal transition.
    Throw on denial/failure. Do not open a separate connection, commit
    independently, or debit another system via a non-atomic RPC.
    Other processing paths must coordinate with the same authoritative lock.
    If it is impossible to use the same transaction because the ledger lives
    elsewhere, agree a host-owned atomic adapter design before activation.
- [ ] Confirm staging MySQL/database ownership and existing schema, backups,
  grants and the trusted migration identity; apply `frontend/server/local-sessions.sql`
  then `frontend/server/local-sessions-monitor.sql` **in staging only**.
  Validate column definitions and InnoDB engines if the tables already exist;
  verify monitor index columns and query plans. The existing narrow
  review-migration GitHub Actions access does not prove permission for these
  paths or runtime access. Runtime needs SELECT/INSERT/UPDATE on local locks
  and jobs, plus only required authoritative ledger privileges. DDL belongs
  to the migration identity. No production grants or migrations from this PR.
- [ ] Confirm Google OAuth setup: HTTPS staging origin and allowed callback
  `<origin>/auth/google/callback`, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET,
  OWNER_EMAIL, existing SESSION_SECRET (>=32 characters), existing session
  table and authentication account mapping. The read-only audit saw Google
  settings absent from the app config; check any other authorized source of
  config without exposing values. Verify real sign-in, identity and logout.
- [ ] Verify staging deployment target, host access and permission to configure
  staging ENV; production Dokku read/deploy access is not evidence of write
  permission. Use a separate staging DB and test identities, not live
  accounts. No paid GPU infrastructure is required.
- [ ] Set staging-only HD_LOCAL_LEDGER_MODULE, a unique random
  HD_LOCAL_SESSION_SECRET (>=32 bytes, server-side only), and optionally
  HD_LOCAL_LEASE_MS (1 minute–2 hours, default 30 minutes). Keep the
  production flag disabled. Never put secret values in Git, CI logs, PRs or
  browser bundles. Do not rotate the session token secret with active leases
  without a plan for outstanding retries.
- [ ] After vetted staging setup, enable staging HD_LOCAL_PROCESSING=1;
  validate real auth, paid/expired/trial limits, cancellation/failure, retry,
  concurrent sessions including other existing processing routes, rollback,
  reset timing, no automatic upload fallback, and live monitor including
  restart, DB outage, abandoned session and MYT midnight. Verify that the
  original server workflow and customer records are unchanged.
- [ ] Agree session retention/reconciliation policy before deleting terminal
  rows: current lifetime readout counts retained successful local sessions,
  and terminal rows preserve idempotency. Do not purge or archive without a
  separate durable counter/idempotency strategy and approval.
- [ ] Record staging evidence plus device validation/Phase 4 and security
  hardening/Phase 5 before requesting production activation.

Security boundary: the server authorizes the official processing flow and
records completion atomically, but a public client engine cannot be made
tamper-proof. A modified browser may misstate media properties/size or success
or execute code offline. This phase does not claim independent media
attestation, DRM, physical device certification or TikTok playback validation.
No server-side fallback or cloud GPU route is added.

---

## Shash handoff — answered

### Authoritative ledger

The TikTok ledger is `frontend/server/tt-ledger.mjs`. It is the authoritative
store for TikTok customers, because their quota has to be debited inside the
same MySQL transaction that records the local session. The WhatsApp ledger
stays in the bot database and is reached through the signed admin API.

| Item | Answer |
| --- | --- |
| Storage | `tt_accounts` and `tt_jobs` in the website database, added by `reviews/004-tt-accounts.sql`. |
| Account key | The verified Google identity `google:<sub>`, the same key `req.hd.id` carries. It is never truncated, so two accounts can never collide. |
| Plans | `trial`, `monthly`, `lifetime`. A paid plan is only ever set by `activatePlan`; no plan is derived from a payment receipt. |
| Trial | 3 successful videos in a rolling 24 hour window, measured from the success timestamps. The first success starts the window, the next credit frees up when the oldest counted success ages out. |
| Expiry | Monthly runs 30 days from activation and renews by adding to the time that is left. Lifetime never expires. |
| Used count | `tt_jobs` holds one row per successful video. The counter is derived from it, so a replayed settlement cannot debit twice. |
| Concurrency | `loadEntitlement` locks the account row `FOR UPDATE` inside the caller's transaction, and the session adapter already holds the per account lock. |
| Provisioning | First verified contact creates the trial account, the same way the WhatsApp bot provisions a trial user on the first message. `loadEntitlement` never creates anything and returns null for a missing account. |

`usage(pool, userId)`, `loadEntitlement(connection, userId)` and
`recordSuccess(connection, {userId, id, plan, now})` satisfy the contract in
`local-ledger.mjs`. Every projection the ledger returns passes
`validateLedgerProjection`.

### Migrations

`reviews/004-tt-accounts.sql` is applied with the migration identity. The
Phase 3 session tables are applied in staging only, in this order:

```
frontend/server/local-sessions.sql
frontend/server/local-sessions-monitor.sql
```

### Google OAuth

Sign-in is live in production. `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
`OWNER_EMAIL` and `SESSION_SECRET` are set, the callback is
`https://jerunghd.com/auth/google/callback`, and a real sign-in, the owner
role and the sign-out are verified.

### Still open before a production activation

- A staging origin needs its own authorised redirect URI. The production
  client only allows `https://jerunghd.com/auth/google/callback`.
- The migration workflow only accepts a file under `reviews/`, so the Phase 3
  session tables cannot be applied by it yet.
- The paid TikTok path has no owner action yet. `activatePlan` is the single
  write path, but nothing calls it.
- The TikTok review routes are not mounted. The shared review module would
  collide with the live WhatsApp review routes.
