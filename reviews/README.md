# Shared Rating & Review

Run [001-reviews.sql](001-reviews.sql) with a migration account against the existing MySQL database used by the Google-authenticated Studio API. The migration creates three review tables and leaves existing accounts, jobs, and subscriptions intact. Give the review API account access to these tables and read access to the existing `jobs` table. Bot workers need access to `review_subjects` and `review_tokens` only.

## API and Google login

Mount the routes in the deployed Express 5 app after its JSON parser and Passport session middleware, and before catch-all routes or error handlers. In the `project-3-google-oauth` source, this means importing the module in `studio-api/src/server.js` and mounting it after the authentication routes. Reuse the existing `db` pool, Passport session, user ID, and verified database role. The `admin` and `owner` roles can moderate reviews. The dashboard preview's local role selector has no effect.

```js
import { mountReviews } from '../../reviews/routes.mjs';

const reviewStore = mountReviews(app, {
  pool: db,
  publicOrigin: process.env.REVIEW_PUBLIC_ORIGIN
});
```

Serve the built frontend at the same HTTPS origin. Route `/api/ws/reviews`, `/api/tt/reviews`, `/api/admin/reviews` and their child paths, plus `/auth/google` and its callback, to the API. Configure the existing OAuth callback and frontend return URL for this host. The review UI reuses the Google sign-in route and restores the review page after the callback. TikTok eligibility is checked against a completed job for the current session's database user ID.

Set `REVIEW_PUBLIC_ORIGIN` to the public frontend origin (for example `https://reviews.example.com`). This is the only new production setting. Reuse the API's existing `DB_HOST`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL`, `SESSION_SECRET`, and deployment settings including `FRONTEND_URL`. Keep the session cookie secure in production. Use the same DB schema and public origin for both WS bot deployments.

## Verified packages and WS eligibility

Backfill `reviewStore.syncSubject({service, subjectId, packageId, profileName, successful})` from authoritative records before enabling the feature. Use `tt` with the existing MySQL user ID or `ws` with the authenticated WhatsApp LID. Supply `successful: true` for historical eligible WS users only. Use verified profile display names and omit private fallbacks such as account IDs, phone numbers, and email addresses. Missing package records leave reviews disabled until synchronized.

Call `syncSubject` on registration and when a verified package is assigned or changed. Synchronize from the current authoritative record so delayed events do not overwrite a newer package. Preserve the last verified package on expiration. Call `reviewStore.recordWhatsAppSuccess(lid, pushName)` after a confirmed successful processing on either bot. When this returns false, synchronize the missing package record from the bot's subscription store before retrying. Public tags read the package projection directly, so package changes leave review content and dates intact.

## Trial and paid bot command

Install the same handler in both deployed Baileys bots with the common database pool. Forward authenticated private message envelopes from the live message receive handler and stop existing command routing when it returns true. Route hook failures to internal telemetry without logging tokens or emitting a WhatsApp reply.

```js
import { reviewStore } from './reviews/store.mjs';
import { whatsappReviewHandler } from './reviews/whatsapp.mjs';

const handleReview = whatsappReviewHandler({
  store: reviewStore(sharedPool),
  publicOrigin: process.env.REVIEW_PUBLIC_ORIGIN
});

// In each bot's live incoming message handler:
if (await handleReview(socket, message)) return;
```

Pass a Baileys-authenticated direct-chat LID or the authenticated PN-to-LID alternate on the envelope. If the deployed Baileys version uses a separate LID mapping API, resolve the mapping in that bot before invoking the handler. Unknown identities and ineligible users are silent. The token is a short-lived bearer link tied to that LID. Treat it like a password and keep authentication headers out of logs. Editing WS reviews requires another `!review` link.

The target branch contains the static frontend and standalone video engine. The OAuth server is on `project-3-google-oauth`. The deployed WS Trial/paid handlers and authoritative subscription store are outside the audited source. Mount and wire the hooks above in those deployments and backfill their records before enabling live reviews.

## Integration tests

Install the test dependencies with `npm --prefix reviews install`. Against a local disposable MySQL or MariaDB instance, run `REVIEW_TEST_SOCKET=/path/to/socket npm --prefix reviews test`. Set `REVIEW_TEST_DB_USER` if the local test account is named something other than `root`. The test account needs permission to create and drop its randomly named test schema. The suite tests the API and bot adapter using local fixtures and does not contact Google or WhatsApp.

## Verified package upgrade date and automatic invitation

Apply `reviews/004-ws-review-package-upgrades.sql` using the existing production migration workflow. It is additive/idempotent and records only signed, verified WS upgrade events. The public badge's upgrade date is separate from the original review creation date and formatted in Malaysia time. Without the table or its grants the existing review flow remains available and package badge updates still apply; bot retains the durable date event until storage confirms. Do not infer historical upgrade dates or overwrite review timestamps. The authenticated `auto-issue` action rejects fewer than ten cumulative successful videos and existing submitted reviews or live manual links. BOT1's signed `sync-packages` promotes an existing subject only; no new review is created and no new WhatsApp message is sent on upgrade.
