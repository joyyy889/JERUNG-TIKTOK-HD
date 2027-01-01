import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac, createHash, randomBytes} from 'node:crypto';
import {once} from 'node:events';
import express from 'express';
import {mountHD} from '../server/routes.mjs';
import {readFile} from 'node:fs/promises';
import {createAdminBridge} from '../server/admin-bridge.mjs';

const secret = randomBytes(32).toString('hex');

function verifySignature(parts, raw) {
  const digest = createHash('sha256').update(raw || '').digest('hex');
  const canonical = ['jerung-admin-api-v1', parts.method, parts.path, parts.timestamp, parts.nonce, digest].join('\n');
  return createHmac('sha256', Buffer.from(secret, 'hex')).update(canonical).digest('hex');
}

test('the bridge signs the request the bot expects', async () => {
  const seen = [];
  const bridge = createAdminBridge({
    secret,
    baseUrl: 'http://127.0.0.1:8099',
    fetchImpl: async (url, options) => {
      seen.push({url, options});
      return new Response(JSON.stringify({ok: true}), {status: 200, headers: {'content-type': 'application/json'}});
    },
  });
  assert.equal(bridge.enabled, true);
  const payload = await bridge.call('POST', '/admin/users/123@lid/package', {packageType: 'weekly'});
  assert.deepEqual(payload, {ok: true});
  assert.equal(seen[0].url, 'http://127.0.0.1:8099/admin/users/123@lid/package');
  const headers = seen[0].options.headers;
  assert.equal(headers['x-admin-signature'], verifySignature({
    method: 'POST',
    path: '/admin/users/123@lid/package',
    timestamp: headers['x-admin-time'],
    nonce: headers['x-admin-nonce'],
  }, seen[0].options.body));
  assert.match(headers['x-admin-nonce'], /^[0-9a-f]{32}$/);
  assert.match(headers['x-admin-time'], /^\d{13}$/);
});

test('the bridge stays closed without a configured secret', async () => {
  const bridge = createAdminBridge({secret: 'nope', baseUrl: 'http://127.0.0.1:8099'});
  assert.equal(bridge.enabled, false);
  await assert.rejects(bridge.call('GET', '/admin/overview'), /not configured/);
});

test('WS admin routes need the owner and forward the signed target', async t => {
  const calls = [];
  const bridge = {
    enabled: true,
    call: async (method, path, body) => {
      calls.push({method, path, body});
      return {users: [{lid: '123@lid'}], total: 1};
    },
  };
  const app = express();
  const listener = app.listen(0, '127.0.0.1');
  t.after(() => listener.close());
  await once(listener, 'listening');
  const origin = 'http://127.0.0.1:' + listener.address().port;
  const actors = {
    owner: {id: 'o', role: 'owner', provider: 'google', emailVerified: true, email: 'owner@example.org'},
    admin: {id: 'a', role: 'admin', provider: 'google', emailVerified: true, email: 'admin@example.org'},
    user: {id: 'u', role: 'customer', provider: 'google', emailVerified: true, email: 'user@example.org'},
  };
  mountHD(app, {
    publicOrigin: origin,
    pool: {execute: async () => [[]]},
    authenticate: req => actors[req.get('actor')],
    adminBridge: bridge,
  });
  const request = (actor, path, body, source = origin) => fetch(origin + '/api/hd/' + path, {
    headers: {actor, origin: source, 'Content-Type': 'application/json'},
    ...(body ? {method: 'POST', body: JSON.stringify(body)} : {}),
  });

  const overview = await request('owner', 'admin/ws/overview');
  assert.equal(overview.status, 200);
  assert.deepEqual(await overview.json(), {users: [{lid: '123@lid'}], total: 1});
  assert.deepEqual(calls[0], {method: 'GET', path: '/admin/overview', body: undefined});

  // The query string is forwarded because it is part of the signed target.
  await request('owner', 'admin/ws/users?package=trial&offset=25');
  assert.equal(calls[1].path, '/admin/users?package=trial&offset=25');

  await request('owner', 'admin/ws/users/123@lid');
  assert.equal(calls[2].path, '/admin/users/123@lid');

  await request('owner', 'admin/ws/users/123@lid/package', {packageType: 'weekly'});
  assert.equal(calls[3].method, 'POST');
  assert.equal(calls[3].path, '/admin/users/123@lid/package');
  assert.deepEqual(calls[3].body, {packageType: 'weekly'});

  // A customer or a non-owner admin never reaches the bot.
  assert.equal((await request('user', 'admin/ws/overview')).status, 403);
  assert.equal((await request('admin', 'admin/ws/overview')).status, 403);
  assert.equal((await request('user', 'admin/ws/users/123@lid/package', {packageType: 'weekly'})).status, 403);
  assert.equal(calls.length, 4);

  // A cross-origin POST is refused before the bot is contacted.
  assert.equal((await request('owner', 'admin/ws/users/123@lid/package', {packageType: 'weekly'}, 'https://evil.example')).status, 403);
  assert.equal(calls.length, 4);
});

test('WS admin routes report a missing bridge instead of failing open', async t => {
  const app = express();
  const listener = app.listen(0, '127.0.0.1');
  t.after(() => listener.close());
  await once(listener, 'listening');
  const origin = 'http://127.0.0.1:' + listener.address().port;
  mountHD(app, {
    publicOrigin: origin,
    pool: {execute: async () => [[]]},
    authenticate: () => ({id: 'o', role: 'owner', provider: 'google', emailVerified: true, email: 'owner@example.org'}),
  });
  const response = await fetch(origin + '/api/hd/admin/ws/overview', {headers: {origin}});
  assert.equal(response.status, 503);
});

test('every live panel the admin page renders has a matching panel module', async () => {
  const admin = await readFile(new URL('../public/admin.js', import.meta.url), 'utf8');
  const live = await readFile(new URL('../public/admin-live.js', import.meta.url), 'utf8');
  const page = await readFile(new URL('../public/joyniky/index.html', import.meta.url), 'utf8');
  const indices = [...admin.matchAll(/id="live-(\d+)"/g)].map(match => Number(match[1]));
  assert.ok(indices.length >= 5, 'the admin page must render live panels');
  for (const index of indices) {
    assert.ok(new RegExp(`\\b${index}:\\s*async`).test(live), `no live panel for index ${index}`);
  }
  // The live module has to exist before the admin script renders.
  assert.ok(page.indexOf('admin-live.js') < page.indexOf('admin.js'), 'the live panel module must load first');
});
