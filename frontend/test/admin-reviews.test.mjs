import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import mysql from 'mysql2/promise';
import express from 'express';
import {mountAdminReviews} from '../server/admin-reviews.mjs';

const host = process.env.HD_TEST_HOST;
const connection = host ? {
  host,
  port: Number(process.env.HD_TEST_PORT || 3306),
  user: process.env.HD_TEST_USER || 'root',
  password: process.env.HD_TEST_PASSWORD || '',
  allowPublicKeyRetrieval: process.env.HD_TEST_ALLOW_PUBLIC_KEY !== 'false',
} : (process.env.HD_TEST_SOCKET ? {socketPath: process.env.HD_TEST_SOCKET, user: 'root'} : null);

test('review moderation needs the owner and only accepts a real review id', {skip: !connection}, async t => {
  const database = 'review_admin_' + randomUUID().replaceAll('-', '');
  const admin = await mysql.createConnection(connection);
  await admin.query('CREATE DATABASE ' + database);
  const pool = mysql.createPool({...connection, database, multipleStatements: true});
  const app = express();
  const listener = app.listen(0, '127.0.0.1');
  t.after(async () => {
    listener.close();
    await pool.end();
    await admin.query('DROP DATABASE ' + database);
    await admin.end();
  });
  await once(listener, 'listening');
  const origin = 'http://127.0.0.1:' + listener.address().port;
  await pool.query(await readFile(new URL('../../reviews/001-reviews.sql', import.meta.url), 'utf8'));
  const actors = {
    owner: {id: 'o', role: 'owner'},
    admin: {id: 'a', role: 'admin'},
    user: {id: 'u', role: 'customer'},
  };
  mountAdminReviews(app, {pool, publicOrigin: origin, authenticate: req => actors[req.get('actor')]});

  const lid = '1234@lid';
  await pool.query(
    'INSERT INTO review_subjects (service,subject_id,package_id,profile_name,ws_has_success) VALUES (?,?,?,?,TRUE)',
    ['ws', lid, 'lifetime', 'Tester']);
  const id = randomUUID();
  await pool.query(
    'INSERT INTO reviews (id,service,subject_id,display_name,rating,comment,created_at,updated_at) VALUES (?,?,?,?,?,?,UTC_TIMESTAMP(3),UTC_TIMESTAMP(3))',
    [id, 'ws', lid, 'Tester', 5, 'Good',]);

  const request = (actor, path, body, source = origin) => fetch(origin + path, {
    headers: {actor, origin: source, 'Content-Type': 'application/json'},
    ...(body ? {method: 'POST', body: JSON.stringify(body)} : {}),
  });

  const list = await request('owner', '/api/admin/reviews/ws');
  assert.equal(list.status, 200);
  const payload = await list.json();
  assert.equal(payload.reviews.length, 1);
  assert.equal(payload.reviews[0].id, id);

  assert.equal((await request('user', '/api/admin/reviews/ws')).status, 403);
  assert.equal((await request('admin', '/api/admin/reviews/ws')).status, 403);

  const hide = await request('owner', `/api/admin/reviews/ws/${id}`, {hidden: true});
  assert.equal(hide.status, 204);
  const [[row]] = await pool.query('SELECT hidden FROM reviews WHERE id=?', [id]);
  assert.equal(Number(row.hidden), 1);

  const show = await request('owner', `/api/admin/reviews/ws/${id}`, {hidden: false});
  assert.equal(show.status, 204);
  const [[shown]] = await pool.query('SELECT hidden FROM reviews WHERE id=?', [id]);
  assert.equal(Number(shown.hidden), 0);

  assert.equal((await request('owner', '/api/admin/reviews/ws/not-a-uuid', {hidden: true})).status, 400);
  // An unknown service is refused; a path without a review id has no route.
  assert.equal((await request('owner', `/api/admin/reviews/xx/${id}`, {hidden: true})).status, 400);
  assert.equal((await request('owner', '/api/admin/reviews/ws', {hidden: true})).status, 404);
  assert.equal((await request('owner', `/api/admin/reviews/ws/${id}`, {hidden: 'yes'})).status, 400);
  assert.equal((await request('owner', `/api/admin/reviews/ws/${id}`, {hidden: true}, 'https://evil.example')).status, 403);
  assert.equal((await request('owner', `/api/admin/reviews/ws/${randomUUID()}`, {hidden: true})).status, 404);
});
