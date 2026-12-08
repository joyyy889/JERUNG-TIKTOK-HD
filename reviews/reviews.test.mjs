import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';
import mysql from 'mysql2/promise';
import { mountReviews } from './routes.mjs';
import { whatsappReviewHandler } from './whatsapp.mjs';

const socketPath = process.env.REVIEW_TEST_SOCKET;

test('shared reviews against a disposable MySQL-compatible database', {skip: !socketPath}, async t => {
  const database = 'reviews_test_' + randomUUID().replaceAll('-', '');
  const admin = await mysql.createConnection({socketPath, user: process.env.REVIEW_TEST_DB_USER || 'root'});
  await admin.query('CREATE DATABASE ' + database);
  const pool = mysql.createPool({socketPath, user: process.env.REVIEW_TEST_DB_USER || 'root', database, multipleStatements: true});
  t.after(async () => {
    await pool.end();
    await admin.query('DROP DATABASE ' + database);
    await admin.end();
  });
  const migration = await readFile(new URL('./001-reviews.sql', import.meta.url), 'utf8');
  await pool.query(migration);
  await pool.query(migration);
  await pool.query('CREATE TABLE jobs (user_id CHAR(36), status VARCHAR(20))');

  const app = express();
  app.use(express.json());
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  // Local fixture identities exercise authorization independently of the live Google callback.
  const store = mountReviews(app, {pool, publicOrigin: origin, authenticate: req => {
    const role = req.get('x-test-account');
    return role && {id: 'google-user-1', role, display_name: 'Google Name', disabled: role === 'disabled'};
  }});
  const http = (path, {token, role, body, foreign = false} = {}) => fetch(origin + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(token && {Authorization: 'Bearer ' + token}),
      ...(role && {'x-test-account': role}),
      ...(body && {'Content-Type': 'application/json', Origin: foreign ? 'https://elsewhere.example' : origin})
    },
    ...(body && {body: JSON.stringify(body)})
  });
  const api = service => '/api/' + service + '/reviews';
  const form = (service, options) => http(api(service) + '/me', options);
  const review = {displayName: 'Reviewer', rating: 4, comment: 'First comment'};
  let wsId;

  await t.test('WhatsApp eligibility, canonical LID, expiry, replacement, atomic consumption and unlimited edits', async () => {
    const sent = [];
    const bot = {sendMessage: async (...args) => sent.push(args)};
    const handle = whatsappReviewHandler({store, publicOrigin: origin});
    const message = {
      key: {remoteJid: '123@s.whatsapp.net', remoteJidAlt: '999:2@lid'},
      message: {conversation: '!review'},
      pushName: 'WhatsApp Name'
    };
    await store.syncSubject({service: 'ws', subjectId: '999@lid', packageId: 'weekly'});
    assert.equal(await handle(bot, message), true);
    assert.equal(sent.length, 0);
    assert.equal(await store.recordWhatsAppSuccess('999@lid'), true);
    assert.equal(await handle(bot, {...message, key: {remoteJid: '123@s.whatsapp.net'}}), true);
    assert.equal(await handle(bot, {...message, key: {...message.key, remoteJid: '1@g.us'}}), true);
    assert.equal(sent.length, 0);
    await handle(bot, message);
    const tr = sent[0][1];
    assert.deepEqual(sent[0], [message.key.remoteJid, {text: tr.text, linkPreview: null}]);
    assert.match(tr.text, /^http:\/\/127\.0\.0\.1:\d+\/#ws-review=[A-Za-z0-9_-]{43}$/);
    const oldToken = tr.text.split('=')[1];
    const token = await store.issueWhatsAppToken('999@lid');
    assert.notEqual(oldToken, token);
    const [[pending]] = await pool.query('SELECT HEX(token_hash) AS digest, TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(3), expires_at) AS ttl FROM review_tokens');
    assert.match(pending.digest, /^[0-9A-F]{64}$/);
    assert(pending.ttl >= 895 && pending.ttl <= 900);
    assert.equal((await form('ws', {token: oldToken})).status, 403);
    assert.deepEqual(await (await form('ws', {token})).json(), {
      packageId: 'weekly', displayName: 'WhatsApp Name', rating: null, comment: '', editing: false
    });
    await pool.query('UPDATE review_tokens SET expires_at = UTC_TIMESTAMP(3) - INTERVAL 1 SECOND');
    assert.equal((await form('ws', {token, body: review})).status, 403);
    const fresh = await store.issueWhatsAppToken('999:5@lid');
    assert.equal((await form('ws', {token: fresh, body: {...review, comment: 'x'.repeat(301)}})).status, 400);
    const replies = await Promise.all([form('ws', {token: fresh, body: review}), form('ws', {token: fresh, body: review})]);
    assert.deepEqual(replies.map(r => r.status).sort(), [204, 403]);
    const [first] = (await (await http(api('ws'))).json()).reviews;
    wsId = first.id;
    assert.deepEqual(Object.keys(first).sort(), ['comment','createdAt','displayName','id','packageId','rating']);
    for (const rating of [1, 5, 4]) {
      const editToken = await store.issueWhatsAppToken('999@lid');
      const details = await (await form('ws', {token: editToken})).json();
      assert.equal(details.displayName, review.displayName);
      assert.equal(details.editing, true);
      assert.equal((await form('ws', {token: editToken, body: {displayName: 'Reviewer', rating, packageId: 'lifetime'}})).status, 204);
    }
    const listing = await (await http(api('ws'))).json();
    assert.equal(listing.total, 1);
    assert.deepEqual(listing.reviews[0], {...first, comment: '', rating: 4});
    const [[dates]] = await pool.query('SELECT created_at, updated_at FROM reviews WHERE service = "ws"');
    assert(dates.updated_at > dates.created_at);
    await store.syncSubject({service: 'ws', subjectId: '999@lid', packageId: 'lifetime'});
    const [[changedDates]] = await pool.query('SELECT created_at, updated_at FROM reviews WHERE service = "ws"');
    assert.deepEqual(changedDates, dates);
    assert.deepEqual((await (await http(api('ws'))).json()).reviews[0], {...first, comment: '', rating: 4, packageId: 'lifetime'});
  });

  await t.test('TikTok OAuth session boundary, completed job, prefill and upsert', async () => {
    assert.equal((await form('tt')).status, 401);
    assert.equal((await form('tt', {role: 'disabled'})).status, 401);
    await store.syncSubject({service: 'tt', subjectId: 'google-user-1', packageId: 'monthly'});
    await pool.query("INSERT INTO jobs VALUES ('google-user-1','failed'), ('other','completed')");
    assert.equal(await (await form('tt', {role: 'user'})).json(), null);
    assert.equal((await form('tt', {role: 'user', body: review})).status, 403);
    await pool.query("INSERT INTO jobs VALUES ('google-user-1','completed')");
    assert.equal((await (await form('tt', {role: 'user'})).json()).displayName, 'Google Name');
    assert.equal((await form('tt', {role: 'user', body: review, foreign: true})).status, 403);
    assert.equal((await form('tt', {role: 'user', body: {...review, rating: 6}})).status, 400);
    assert.equal((await form('tt', {role: 'user', body: review})).status, 204);
    assert.equal((await form('tt', {role: 'user', body: {...review, rating: 3}})).status, 204);
    assert.equal((await (await form('tt', {role: 'user'})).json()).rating, 3);
    assert.equal((await (await http(api('tt'))).json()).total, 1);
    assert.equal((await http(api('tt') + '?package=weekly')).status, 400);
    await assert.rejects(store.syncSubject({service: 'tt', subjectId: 'google-user-1', packageId: 'weekly'}), TypeError);
  });

  await t.test('public page sizes, filters and moderator authorization', async () => {
    for (let i = 1; i <= 6; i++) {
      const user = 'fixture-' + i;
      await pool.execute("INSERT INTO jobs VALUES (?, 'completed')", [user]);
      await store.syncSubject({service: 'tt', subjectId: user, packageId: 'trial'});
      await store.submit('tt', user, {...review, rating: 5});
    }
    const [first, next, filtered] = await Promise.all(['', '?offset=5', '?package=trial&rating=5'].map(async query =>
      (await http(api('tt') + query)).json()));
    assert.deepEqual([first.total, first.reviews.length, first.more, next.reviews.length, next.more], [7, 5, true, 2, false]);
    assert.equal(filtered.reviews.length, 5);
    assert(filtered.reviews.every(r => r.packageId === 'trial' && r.rating === 5));
    assert(first.reviews[0].createdAt >= next.reviews[0].createdAt);
    const endpoint = '/api/admin/reviews/ws';
    const item = endpoint + '/' + wsId;
    assert.equal((await http(endpoint)).status, 401);
    assert.equal((await http(item, {role: 'user', body: {hidden: true}})).status, 403);
    assert.equal((await http(item, {role: 'admin', body: {hidden: true, rating: 1}})).status, 204);
    assert.deepEqual(await (await http(api('ws'))).json(), {total: 0, average: null, reviews: [], more: false});
    const hidden = (await (await http(endpoint, {role: 'owner'})).json()).reviews[0];
    assert.equal(hidden.hidden, 1);
    assert.equal(hidden.rating, 4);
    assert.equal((await http(item, {role: 'owner', body: {hidden: false}})).status, 204);
    assert.equal((await (await http(api('ws'))).json()).average, 4);
    assert.equal((await (await http(api('tt'))).json()).total, 7);
  });
});
