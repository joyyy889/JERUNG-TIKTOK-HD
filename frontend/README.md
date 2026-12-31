# JERUNG HD frontend

Use Node.js 20 or later. From the repository root, run `npm --prefix frontend run build`.
Serve `frontend/dist/` with a static HTTP server that supports directory indexes.

- `/` opens the landing page.
- `/joyniky/` opens the admin preview.
- `/?audit=1` enables the local audit controls.

Publish only `dist/` when sharing a development preview. The audit and admin
screens require backend integration before production deployment. See
[TESTING-NOTES.txt](TESTING-NOTES.txt) for the original Fix 10 notes.

## Production image

The repository root `Dockerfile` builds one image that serves the site, the
guarded admin page and the HD API. `server/app.mjs` reads its configuration
from the environment so the runtime survives a rebuild:

| Variable | Purpose |
| --- | --- |
| `PUBLIC_ORIGIN` | HTTPS origin the site is served from. Google rejects bare IP callbacks, so sign-in stays locked until this is a hostname. |
| `HD_DATABASE_USER`, `HD_DATABASE_PASSWORD`, `HD_DATABASE_NAME` | Credentials for the site database. |
| `HD_DATABASE_SOCKET` | MySQL socket path. Set this instead of the host and port to reach a local server. |
| `HD_DATABASE_HOST`, `HD_DATABASE_PORT` | Used when `HD_DATABASE_SOCKET` is unset. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | OAuth client for the sign-in redirect at `/auth/google/callback`. |
| `OWNER_EMAIL` | Google account that receives the owner role and the admin page. |
| `SESSION_SECRET` | At least 32 characters. |
| `DEFAULT_PAYMENT_REFERRAL` | Referral code for direct traffic. |

The admin page is served only from `/joyniky/` and only to the owner; the
image removes it from the static tree so the file cannot be fetched directly.
Keep every secret in the platform's environment store, never in the image or
the repository.

## HD account and payment integration

The static build ships only public files. Mount the optional Express 5 router on
the same HTTPS origin before any SPA fallback. Install dependencies with
`npm ci` in frontend and apply `server/schema.sql` once to the application
MariaDB/MySQL database. Use a mysql2/promise pool. Apply your session middleware
before the router. Give this route its own JSON parser by mounting before any
global body parser. Set the reverse proxy limit to accommodate 6 MiB of JSON.

```js
import {mountHD} from './server/routes.mjs';

mountHD(app, {
  pool,
  publicOrigin: process.env.PUBLIC_ORIGIN,
  authenticate: resolveSession,
  googleLogin: '/auth/google',
  defaultReferral: process.env.DEFAULT_PAYMENT_REFERRAL,
  usage: readAccountUsage,
  monitor: readProcessingCounters
});
```

The host supplies these functions and the Google OAuth route. They are not
included in the static app. Never derive identity, verification flags or roles
from browser form fields, query parameters or untrusted headers.

- resolveSession(req) returns null or a trusted session with a globally unique
  stable id, name, disabled flag and role. Admin access requires admin or owner.
  Checkout requires provider google, emailVerified true and email. Validate the
  same-origin returnTo path in the OAuth handler and preserve its ref query.
- readAccountUsage(id) reads the processing ledger. Return plan trial with
  remaining (0–3) and resetAt (epoch milliseconds, null before first use).
  Count only successful jobs. Reset the allowance 24 hours after the first
  successful job. For monthly return processed and expiresAt in epoch ms.
  For lifetime return processed. Enforcement stays with the processing service.
- readProcessingCounters('ws' or 'tt') returns online (boolean), processing,
  today and total (nonnegative integers). Missing data displays as unavailable.
- Open Admin Profile once per signed-in recipient to generate a referral.
  Configure the default code for direct traffic if needed. Unknown referral
  codes never fall back to a different recipient. A profile needs a recipient,
  WhatsApp digits and a QR before checkout works.
- Requests start pending. The trusted activation workflow should update
  hd_requests.status to activated or rejected by request ID in the same
  transaction as the entitlement decision. Owner revenue sums activated
  amounts in sen. This integration does not approve receipts or grant plans.
  Apply your normal access revocation, rate limits, backup encryption and
  retention policies to the database containing private receipts and images.

Run `HD_TEST_SOCKET=/path/to/test.sock npm test` from frontend against a
disposable database server with local root access. The suite creates and
removes a separate test database and skips without a socket. Set
`HD_TEST_HOST`, `HD_TEST_PORT`, `HD_TEST_USER` and `HD_TEST_PASSWORD` instead
to run it against a server reached over TCP.

## TikTok Checker and adaptive uploads

The existing HD router exposes POST /api/hd/checker for public TikTok URLs.
It calls TikWM and runs local FFprobe on the returned playback file. Install
FFprobe on PATH, allow outbound HTTPS to TikWM and its media CDN, and apply
rate limits at the reverse proxy. The checker limits media to 256 MiB per
request and three concurrent checks per process. If the stream is unavailable,
the interface retains the post details without guessing the technical fields.
Engagement is (likes + comments + shares) / views × 100.

To enable production processing, pass an async processVideo function to mountHD.
The host supplies this adapter because the repository has no deployed worker,
quota ledger or download service. It receives userId, plan, method (jerung, hdr
or resolution), target, format, size in bytes, input (Node readable stream),
signal and onProgress. Validate uploaded content, enforce entitlements and
reserve usage atomically in the worker. Report measured processing percentages
only when available. Resolve with {download: '/private/path'} once the
authenticated same-origin download is ready. Reject failures and respect aborts.

Allow streamed octet-stream bodies up to 1,000,000,000 bytes on /api/hd/process
only. Keep response buffering off for live progress and configure a timeout
appropriate to the worker. With no adapter the production button remains
disabled. The opt-in audit screen never uploads files or creates downloads.

### Smart Codec Optimization adapter contract

The API now passes `codecMode: 'original' | 'optimized'` to the existing
`processVideo` adapter. Missing mode means Original; Optimized is accepted only
for Jerung Method and only if the host explicitly marks
`processVideo.supportsCodecOptimization = true`. Before setting that flag,
ensure the host passes the field to HQ `optimizeVideo(input, output,
{method:'jerung', codecMode})` (or CLI `--codec-mode`) and retains its quota,
cancellation and private-download guarantees. HDR and resolution requests keep
the existing transform behavior. No host worker or quota ledger exists in this
repo; the production app intentionally remains unavailable until configured.

The browser advisor reads video sample sizes from bounded local MP4 metadata,
not total file size; its estimate is video-data savings relative to Original,
not an exact final MP4 size. It only recommends, never changes the choice.
The selector stays disabled for Optimized until the adapter advertises support.
