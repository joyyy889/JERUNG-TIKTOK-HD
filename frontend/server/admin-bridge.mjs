import {createHash, createHmac, randomBytes, timingSafeEqual} from 'node:crypto';

// Signed client for the bot's admin API.
//
// The website never reads the bot database. It forwards an authenticated owner
// request, signs it with the shared secret and returns the bot's answer. The
// secret is owner-equivalent, so it stays server-side only.
const SECRET = /^[0-9a-f]{64}$/;
const PREFIX = 'jerung-admin-api-v1';

function canonical({method, path, timestamp, nonce, body}) {
  const digest = createHash('sha256').update(body || '').digest('hex');
  return [PREFIX, method, path, timestamp, nonce, digest].join('\n');
}

export function createAdminBridge({secret, baseUrl, fetchImpl = fetch, now = Date.now, timeoutMs = 8000}) {
  const enabled = typeof secret === 'string' && SECRET.test(secret) && Boolean(baseUrl);
  let origin = '';
  try { origin = new URL(baseUrl).origin; } catch { origin = ''; }

  async function call(method, path, body) {
    if (!enabled) throw Object.assign(new Error('Admin API is not configured'), {status: 503});
    const raw = body === undefined ? '' : JSON.stringify(body);
    const timestamp = String(now());
    const nonce = randomBytes(16).toString('hex');
    const signature = createHmac('sha256', Buffer.from(secret, 'hex'))
      .update(canonical({method, path, timestamp, nonce, body: raw})).digest('hex');
    const response = await fetchImpl(origin + path, {
      method,
      headers: {
        'content-type': 'application/json',
        'x-admin-time': timestamp,
        'x-admin-nonce': nonce,
        'x-admin-signature': signature,
      },
      ...(raw ? {body: raw} : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let payload = null;
    try { payload = text ? JSON.parse(text) : null; } catch { payload = null; }
    if (!response.ok) {
      const error = new Error(payload?.error || `Admin API HTTP ${response.status}`);
      error.status = response.status === 403 ? 502 : response.status;
      throw error;
    }
    return payload;
  }

  return {enabled, call, canonical};
}
