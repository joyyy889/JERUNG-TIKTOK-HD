import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {once} from 'node:events';
import {securityHeaders, securityHeadersMiddleware} from '../server/security-headers.mjs';

test('every response carries the security headers', async t => {
  const app = express();
  app.use(securityHeadersMiddleware);
  app.get('/probe', (_req, res) => res.send('ok'));
  const listener = app.listen(0, '127.0.0.1');
  t.after(() => listener.close());
  await once(listener, 'listening');
  const response = await fetch('http://127.0.0.1:' + listener.address().port + '/probe');
  assert.equal(response.status, 200);
  for (const [name, value] of Object.entries(securityHeaders)) {
    assert.equal(response.headers.get(name), value, name);
  }
});

test('the policy keeps the site self-contained and blocks framing', () => {
  const policy = securityHeaders['Content-Security-Policy'];
  assert.match(policy, /default-src 'self'/);
  assert.match(policy, /script-src 'self'/);
  assert.match(policy, /frame-ancestors 'none'/);
  assert.match(policy, /object-src 'none'/);
  assert.match(policy, /base-uri 'self'/);
  assert.match(policy, /form-action 'self'/);
  assert.doesNotMatch(policy, /unsafe-eval/);
  assert.match(securityHeaders['X-Frame-Options'], /DENY/);
  assert.match(securityHeaders['Strict-Transport-Security'], /max-age=\d{7,}/);
});
