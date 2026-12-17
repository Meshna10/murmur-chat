import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import mongoose from 'mongoose';
import { io as connect } from 'socket.io-client';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp } from '../server/app.js';

let db, app, base;
const sockets = [];
before(async () => {
  db = await MongoMemoryServer.create();
  app = await createApp({ mongoUri: db.getUri(), secret: 'test-secret', authLimit: 1000 });
  app.server.listen(0);
  await once(app.server, 'listening');
  base = `http://localhost:${app.server.address().port}`;
});
after(async () => {
  sockets.forEach((s) => s.close());
  app.io.close();
  await mongoose.disconnect();
  await db.stop();
});

async function call(path, { cookie, body } = {}) {
  const res = await fetch(`${base}/api${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(cookie && { cookie }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, data: await res.json(), cookie: res.headers.get('set-cookie')?.split(';')[0] };
}
async function person(username) {
  const r = await call('/register', { body: { username, displayName: username, password: 'password123' } });
  assert.equal(r.status, 201);
  const socket = connect(base, { extraHeaders: { cookie: r.cookie }, forceNew: true });
  sockets.push(socket);
  await once(socket, 'connect');
  return { ...r.data, cookie: r.cookie, socket };
}
const dm = async (a, b) => (await call('/conversations', { cookie: a.cookie, body: { memberIds: [b.id] } })).data;
const send = (p, conversationId, text, clientId = crypto.randomUUID()) =>
  p.socket.emitWithAck('message:send', { conversationId, text, clientId });

test('accounts: duplicates, weak passwords, wrong passwords and injection are rejected', async () => {
  const body = { username: 'Asha', displayName: 'Asha', password: 'password123' };
  assert.equal((await call('/register', { body })).status, 201);
  assert.equal((await call('/register', { body: { ...body, username: 'asha' } })).status, 409);
  assert.equal((await call('/register', { body: { ...body, username: 'x1y', password: 'short' } })).status, 400);
  assert.equal((await call('/login', { body: { username: 'asha', password: 'wrong' } })).status, 401);
  assert.equal((await call('/login', { body: { username: { $ne: null }, password: 'password123' } })).status, 400);
  const ok = await call('/login', { body: { username: 'ASHA', password: 'password123' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.passwordHash, undefined);
  assert.equal((await call('/me')).status, 401);
});

test('direct messages arrive live, are saved, and track unread', async () => {
  const [a, b] = [await person('dm_a'), await person('dm_b')];
  const [c1, c2] = await Promise.all([dm(a, b), dm(b, a)]);
  assert.equal(c1.id, c2.id);

  const arrived = once(b.socket, 'message:new');
  const { message } = await send(a, c1.id, '  hello <b>there</b>  ');
  assert.equal((await arrived)[0].text, 'hello <b>there</b>');

  const unread = async () => (await call('/conversations', { cookie: b.cookie })).data[0].unread;
  assert.equal(await unread(), 1);
  await b.socket.emitWithAck('read', { conversationId: c1.id, messageId: message.id });
  assert.equal(await unread(), 0);
});

test('empty, oversized and retried messages', async () => {
  const [a, b] = [await person('v_a'), await person('v_b')];
  const c = await dm(a, b);
  assert.ok((await send(a, c.id, '   ')).error);
  assert.ok((await send(a, c.id, 'x'.repeat(4001))).error);
  const first = await send(a, c.id, 'once', 'same-id');
  const retry = await send(a, c.id, 'once', 'same-id');
  assert.equal(first.message.id, retry.message.id);
  assert.equal((await call(`/conversations/${c.id}/messages`, { cookie: a.cookie })).data.messages.length, 1);
});

test('outsiders cannot read or post', async () => {
  const [a, b, x] = [await person('o_a'), await person('o_b'), await person('o_x')];
  const c = await dm(a, b);
  await send(a, c.id, 'private');
  assert.equal((await call(`/conversations/${c.id}/messages`, { cookie: x.cookie })).status, 404);
  assert.ok((await send(x, c.id, 'hi')).error);
  const anon = connect(base, { forceNew: true, reconnection: false });
  sockets.push(anon);
  assert.equal((await once(anon, 'connect_error'))[0].message, 'unauthorized');
});

test('groups reach every member', async () => {
  const [a, b, c] = [await person('g_a'), await person('g_b'), await person('g_c')];
  const g = (await call('/conversations', { cookie: a.cookie, body: { name: 'Trip', memberIds: [b.id, c.id] } })).data;
  const both = Promise.all([once(b.socket, 'message:new'), once(c.socket, 'message:new')]);
  await send(a, g.id, 'hi all');
  assert.deepEqual((await both).map(([m]) => m.text), ['hi all', 'hi all']);
});

test('history pages in order without gaps', async () => {
  const [a, b] = [await person('p_a'), await person('p_b')];
  const c = await dm(a, b);
  for (let i = 0; i < 60; i++) await send(a, c.id, String(i));
  const p1 = (await call(`/conversations/${c.id}/messages`, { cookie: a.cookie })).data;
  const p2 = (await call(`/conversations/${c.id}/messages?before=${p1.messages[0].id}`, { cookie: a.cookie })).data;
  assert.equal(p1.hasMore, true);
  assert.equal(p2.hasMore, false);
  assert.deepEqual([...p2.messages, ...p1.messages].map((m) => m.text), Array.from({ length: 60 }, (_, i) => String(i)));
});
