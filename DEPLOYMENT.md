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
