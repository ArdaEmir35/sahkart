import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer, http, openWs } from './harness.mjs';
import { request } from './play.mjs';

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.stop(); });

async function roomPair(tc = '0') {
  const a = (await http(srv.url, '/api/room', { tc })).body;
  const b = (await http(srv.url, '/api/join', { code: a.id })).body;
  return { a, b };
}

test('süre, kimse bağlı değilken de sunucuda biter', { skip: !!process.env.SERVER_URL }, async () => {
  const { a, b } = await roomPair('60+2');
  const c0 = await openWs(srv.url, a.id, a.token);
  await c0.next('state');
  const r = await request(c0, { a: '_testSetClock', left: [1500, 60000] });
  assert.equal(r.t, 'ack');
  c0.close();
  await sleep(3000);
  const c1 = await openWs(srv.url, b.id, b.token);
  const s = await c1.next('state');
  assert.equal(s.p.view.over, true);
  assert.equal(s.p.view.reason, 'time');
  assert.equal(s.p.view.winner, 1);
  assert.equal(s.p.status, 'over');
  c1.close();
});

test('sohbet: hazır mesaj ve emoji iki tarafa gider, bilinmeyen reddedilir', async () => {
  const { a, b } = await roomPair();
  const c0 = await openWs(srv.url, a.id, a.token);
  const c1 = await openWs(srv.url, b.id, b.token);
  const ok = await request(c0, { a: 'chat', kind: 'phrase', value: 'gg' });
  assert.equal(ok.t, 'ack');
  assert.equal(ok.p.msg.value, 'gg');
  const got = await c1.next('chat');
  assert.deepEqual([got.msg.from, got.msg.kind, got.msg.value], [0, 'phrase', 'gg']);
  assert.equal((await request(c1, { a: 'chat', kind: 'emoji', value: '🔥' })).t, 'ack');
  const bad = await request(c1, { a: 'chat', kind: 'phrase', value: 'insult' });
  assert.equal(bad.code, 'badChat');
  c0.close(); c1.close();
});

test('sohbet: serbest yazı web odasında açık, 200 karaktere kısalır', async () => {
  const { a, b } = await roomPair();
  const c0 = await openWs(srv.url, a.id, a.token);
  const c1 = await openWs(srv.url, b.id, b.token);
  await c0.next('presence', 8000, m => m.online[1] && m.textChat === true);
  const r = await request(c0, { a: 'chat', kind: 'text', value: 'x'.repeat(250) });
  assert.equal(r.t, 'ack');
  const got = await c1.next('chat');
  assert.equal(got.msg.value.length, 200);
  c0.close(); c1.close();
});

test('sohbet: uygulamadan biri varsa serbest yazı iki taraf için kapalı', async () => {
  const { a, b } = await roomPair();
  const c0 = await openWs(srv.url, a.id, a.token);
  const c1 = await openWs(srv.url, b.id, b.token, { app: true });
  const p0 = await c0.next('presence', 8000, m => m.online[1]);
  assert.equal(p0.textChat, false);
  const p1 = await c1.next('presence', 8000, m => m.online[0] && m.online[1]);
  assert.equal(p1.textChat, false);
  const r = await request(c0, { a: 'chat', kind: 'text', value: 'merhaba' });
  assert.equal(r.code, 'chatTextOff');
  assert.equal(c1.messages.some(m => m.t === 'chat'), false);
  c0.close(); c1.close();
});

test('sohbet: hızlı mesaj sınırı (10 sn içinde 6)', async () => {
  const { a } = await roomPair();
  const c0 = await openWs(srv.url, a.id, a.token);
  const results = [];
  for (let i = 0; i < 7; i++) results.push(await request(c0, { a: 'chat', kind: 'emoji', value: '👍' }));
  assert.deepEqual(results.slice(0, 6).map(r => r.t), Array(6).fill('ack'));
  assert.equal(results[6].code, 'chatTooFast');
  c0.close();
});

test('temizlik: bitmiş oyun süresi dolunca silinir', { skip: !!process.env.SERVER_URL }, async () => {
  const { a, b } = await roomPair();
  const c0 = await openWs(srv.url, a.id, a.token);
  await c0.next('state');
  await request(c0, { a: 'resign' });
  c0.close();
  await sleep(10500);
  const r = await fetch(srv.url + `/ws?id=${a.id}&token=${a.token}`);
  assert.equal(r.status, 401);
  const j = await http(srv.url, '/api/join', { code: a.id });
  assert.deepEqual(j.body, { error: 'noRoom' });
  void b;
});
