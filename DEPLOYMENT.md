# Deployment

## Where it runs

The site, the admin page and the HD API are one image served by the Dokku
application `jerung-tiktok-hd` on `t3-node` (`103.191.76.168`).

- Public URL: `https://jerunghd.com` — `www.jerunghd.com` redirects to it.
- Plain HTTP redirects to HTTPS; the certificate challenge stays on HTTP.
- The server address itself serves nothing. A request to `103.191.76.168` is
  answered with `444`, so the site is reachable by hostname only.

## DNS and certificates

The domain is registered at Porkbun under the account `joyjerung`. The apex
and `www` hold `A` records for `103.191.76.168`; the nameservers are
Porkbun's.

TLS is handled by certbot, installed in `/opt/jerung-ip-certbot`, not by the
Dokku certificate plugin. The challenge is served from `/var/lib/jerung-acme`,
and `jerunghd-renew.timer` checks for renewal twice a day. After a certificate
change, reload nginx so the new files are used.

## Deploying

Open a pull request targeting `main` in `joyyy889/JERUNG-TIKTOK-HD`.
The workflow in `.github/workflows/ci-deploy.yml` runs the MySQL test suite
and Chromium/WebKit functional smoke tests on pull requests and pushes to
`main`. Only a successful run on `main` can deploy the tested commit to
Dokku; pull request runs never deploy. The deploy repository is a deployment
target, not a shared branch.

`main` now contains the complete former `jerung-hq-engine` history and is
the canonical production branch. The old HQ branch is retained as a reference;
do not use it for production releases.

## Configuration

Every setting lives in the application's environment on the server. Run
`dokku config:keys jerung-tiktok-hd` to list them; the values are never
written to the repository or to the image.

| Key | Purpose |
| --- | --- |
| `PUBLIC_ORIGIN` | `https://jerunghd.com`. Google rejects bare IP callbacks, so sign-in stays locked while this names an address. |
| `HD_DATABASE_USER`, `HD_DATABASE_PASSWORD`, `HD_DATABASE_NAME` | Credentials for `jerung_tiktok_site`. |
| `HD_DATABASE_SOCKET` | Mounts the local MySQL socket into the container. |
| `SESSION_SECRET` | Signs the session cookie. At least 32 characters. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | OAuth client for `/auth/google/callback`. |
| `OWNER_EMAIL` | The Google account that receives the owner role. |
| `DEFAULT_PAYMENT_REFERRAL` | Referral code used for direct traffic. |

## Turning on Google sign-in

The admin page stays locked until the OAuth client and the owner address are
set. With a domain in place the remaining work is a console client:

1. Create a project in the Google Cloud console and add a web OAuth client.
2. Set the authorised JavaScript origin to `https://jerunghd.com`.
3. Set the authorised redirect URI to `https://jerunghd.com/auth/google/callback`.
4. On the consent screen, keep the publishing status in testing and add the
   owner account as a test user, or publish the app.
5. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `OWNER_EMAIL` on the
   application, then restart it.

The owner sign-in opens `/joyniky/`. The first visit creates the referral
code and the payment profile, and that referral can then be used as
`DEFAULT_PAYMENT_REFERRAL`.

## Phase 3 local client engine (opt-in, staging first)

The browser can process the video on the customer's own device. The server
still owns the quota: it reserves a lease, checks the entitlement and debits
the account in the same MySQL transaction that records the session.

| Key | Purpose |
| --- | --- |
| `HD_LOCAL_PROCESSING` | `1` turns the feature on. The image default is `0`. |
| `HD_LOCAL_LEDGER_MODULE` | Absolute path of the authoritative ledger module. It must be a server only path, never under the public site directory. |
| `HD_LOCAL_SESSION_SECRET` | Signs the lease token. At least 32 bytes, generated once and never rotated while leases are open. |
| `HD_LOCAL_LEASE_MS` | Lease length in milliseconds, one minute to two hours. Default 30 minutes. |

The TikTok ledger is `frontend/server/tt-ledger.mjs` in the image, so the
path is `/app/frontend/server/tt-ledger.mjs`. It reads and writes two
additive tables:

- `tt_accounts` — the plan, the processed counter and the expiry of one
  account. The account is the trial: 3 successful videos in a rolling 24 hour
  window. A monthly plan runs 30 days from activation and a lifetime plan
  never expires. A plan is never derived from a payment receipt.
- `tt_jobs` — one row per successful video. The primary key is the
  idempotency guard, so a replayed settlement cannot debit the same video
  twice.

Apply the schema with the migration identity, never as the application user:

```
reviews/004-tt-accounts.sql
```

The Phase 3 session tables are applied in staging only, in this order:

```
frontend/server/local-sessions.sql
frontend/server/local-sessions-monitor.sql
```

Enable the flag only after a staging run has verified a real sign-in, the
trial limits, a cancellation and a failure, a retry, two concurrent sessions,
a restart, and the live monitor across a Malaysia time midnight.

## WhatsApp admin API (optional, fail-closed)

The WhatsApp ledger (users, packages, jobs, activity, sales) lives in the bot
database, which the website cannot read. BOT 1 can serve it over a small signed
HTTP API instead.

- Generate one random 32-byte lowercase hex key. Set `ADMIN_API_SECRET` to it
  on BOT 1 and `ADMIN_API_URL` to the bot's address, for example
  `http://172.17.0.1:8099`.
- On BOT 1 set `ADMIN_API_BIND` to the addresses it may listen on. Keep
  loopback and the container bridge; never a public address. `ADMIN_API_PORT`
  defaults to 8099.
- The website exposes the results only to an authenticated owner session under
  `/api/hd/admin/ws/`. Every request to the bot carries an HMAC signature and
  a single-use nonce, so a captured request cannot be replayed.
- Without the secret the routes answer 503 and nothing else changes.

Keep the key out of Git, CI logs and chat. The key is owner-equivalent: it
can activate a package, reset a trial or revoke access.

## WS Smart Review bridge (optional, fail-closed)

In the website database apply `reviews/001-reviews.sql` followed by
`reviews/002-smart-review.sql` with a migration account. Grant the website DB
user SELECT/INSERT/UPDATE/DELETE on these review tables (no direct bot DB
access required). Set **REVIEW_BRIDGE_SECRET** to the same random 32-byte
lowercase hex key on the website, BOT 1 and BOT 2. Keep it out of Git and logs.
Restart the apps after configuring. Without the secret or schema, the WS
bridge stays disabled and the rest of the site starts normally.

The bot authenticates signed HTTPS issue/claim requests using a timestamp
and persisted nonce. Review links contain only an opaque signed token in
the fragment; 15-minute expiration, one successful submit, editable via a
new command. The verified label comes from the bot's authoritative
entitlement and successful video count. Browser GET, preview and scripted
events do not acknowledge opening. The first real pointer/keyboard interaction
with the visible form submits the authenticated opened callback. Bots pull
one-time claims using their own role; deletion failure never invalidates
review access. No incoming public bot port is required. A copied/forwarded
unexpired bearer link can confer review access; request a new link to replace it.
Claims are best effort if a connection fails after a claim was consumed.
The feature does not change TikTok authentication, reviews or processing.

A second review place needs no browser: the signed `submit` action
(`POST /api/ws/review-bridge/submit`) lets a bot store `!review <1-5> [comment]`
directly. The same role/package and `successful: true` checks apply; the
display name is the WhatsApp profile name, or `JERUNG HD User` when empty.
Repeating the command edits that user's single review.


### Trial review reward (BOT 1)

Apply `reviews/003-ws-review-rewards.sql` in the website database with the
migration account and grant the website user SELECT/INSERT/UPDATE on
`ws_review_rewards`. Restart the website after applying it. BOT 1 creates
its own redemption ledger on startup via its normal schema bootstrap.
No new shared secret or cross-database grants are needed.

Both chat and browser trial-review submissions create a permanent reward
intent in the same transaction as the saved review. The BOT 1 signed poll
reads outstanding intents without deleting them; it acknowledges an intent
only after the bot commits the quota reset and redemption record (or checks
that the user is no longer an eligible trial user). The two databases do
not offer a shared ACID transaction: the durable outbox and retry-safe
redemption ensure eventual, at-most-once application after recovery. Opening
a review link does not create a reward. Rating is irrelevant; later edits
do not create a second intent. Existing reviews are not backfilled.

If the new migration or grants are absent, the existing review bridge
continues working but rewards are disabled until migration and restart.
Never truncate either permanent reward ledger.

## WhatsApp Live Monitor

The website's existing `GET /api/hd/monitor/ws` is supplied by signed
aggregate snapshots from BOT 1 (Trial/Package) and BOT 2 (Lifetime).
Use the existing `REVIEW_BRIDGE_SECRET` shared across the three apps;
the monitor HMAC uses a separate protocol namespace. No new secret,
website DB migration, database credentials or cross-database grants are
needed. The restricted website migration account remains untouched.

Deploy this website and the matching bot release. Bots post to
`/api/ws/monitor/snapshot` every 15 seconds, with bounded timeout;
the website retains only two in-memory snapshots for up to 45 seconds.
Public GET returns aggregated counters and per-bot connection states,
never raw messages, user identifiers or DB credentials. The shared
historical total is not added twice. An unavailable bot makes the
combined active-job count unknown; an explicitly disconnected or
maintenance-paused bot is offline. Daily totals reset at Malaysia
midnight. Older data cannot distinguish skipped from delivered jobs;
the first monitored day is labelled partial. After restart, allow one
heartbeat interval for new data. Set `WS_MONITOR_ENABLED=false` on the
website or bots to disable the monitor independently of reviews.
The TikTok processing monitor is unchanged.
