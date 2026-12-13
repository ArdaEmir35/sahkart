import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, http, openWs } from './harness.mjs';
import { request, playToEnd } from './play.mjs';

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.stop(); });

async function roomPair(tc = '0') {
  const a = await http(srv.url, '/api/room', { tc });
  const b = await http(srv.url, '/api/join', { code: a.body.id });
  return { a: a.body, b: b.body };
}

test('oda kur ve katıl; dolu oda ve olmayan oda', async () => {
  const a = await http(srv.url, '/api/room', { tc: '300+3' });
  assert.equal(a.status, 200);
  assert.match(a.body.id, /^[ABCDEFGHJKLMNPRSTUVYZ]{4}$/);
  assert.equal(a.body.side, 0);
  assert.equal(a.body.status, 'waiting');
  assert.match(a.body.token, /^[0-9a-f]{40}$/);
  const b = await http(srv.url, '/api/join', { code: a.body.id.toLowerCase() });
  assert.equal(b.body.side, 1);
  assert.equal(b.body.id, a.body.id);
  const c = await http(srv.url, '/api/join', { code: a.body.id });
  assert.deepEqual(c.body, { error: 'roomFull' });
  const d = await http(srv.url, '/api/join', { code: 'ZZZY' });
  assert.deepEqual(d.body, { error: 'noRoom' });
});

test('tam oyun: rakibin eli ve kimlikler hiçbir mesajda sızmaz', async () => {
  const { a, b } = await roomPair();
  const c0 = await openWs(srv.url, a.id, a.token);
  const c1 = await openWs(srv.url, b.id, b.token);
  const tokens = [a.token, b.token];
  const check = (msg, side) => {
    const v = msg.p.view;
    assert.equal(msg.p.side, side);
    assert.equal(v.hands[side].length > 0 || v.over, true);
    for (const card of v.hands[1 - side]) assert.deepEqual(Object.keys(card), ['id']);
    assert.equal(typeof v.deck, 'number');
  };
  const last = await playToEnd([c0, c1], check);
  assert.equal(last[0].p.view.over, true);
  for (const c of [c0, c1]) {
    const all = JSON.stringify(c.messages);
    for (const t of tokens) assert.equal(all.includes(t), false, 'kimlik sızdı');
  }
  c0.close(); c1.close();
});

test('sırası olmayan hamle notTurn; yanlış kimlik 401', async () => {
  const { a, b } = await roomPair();
  const c1 = await openWs(srv.url, b.id, b.token);
  await c1.next('state');
  const r = await request(c1, { a: 'draw' });
  assert.equal(r.t, 'err');
  assert.equal(r.code, 'notTurn');
  const bad = await fetch(srv.url + `/ws?id=${a.id}&token=${'0'.repeat(40)}`);
  assert.equal(bad.status, 401);
  await assert.rejects(openWs(srv.url, a.id, '0'.repeat(40)));
  c1.close();
});

test('yeniden bağlanma: aynı durum hemen gelir; ikinci sekme ilkini kapatır', async () => {
  const { a, b } = await roomPair();
  const c0 = await openWs(srv.url, a.id, a.token);
  let c1 = await openWs(srv.url, b.id, b.token);
  const before1 = await c1.next('state');
  c1.close();
  await c1.closed;
  c1 = await openWs(srv.url, b.id, b.token);
  const after1 = await c1.next('state');
  assert.equal(after1.p.view.gameId, before1.p.view.gameId);
  assert.deepEqual(after1.p.view.hands[1].map(c => c.id), before1.p.view.hands[1].map(c => c.id));
  assert.equal(after1.p.side, 1);
  const c0b = await openWs(srv.url, a.id, a.token);
  await c0b.next('state');
  await c0.closed;
  c0b.close(); c1.close();
});

test('çevrimiçi göstergesi: rakip ayrılınca false', async () => {
  const { a, b } = await roomPair();
  const c0 = await openWs(srv.url, a.id, a.token);
  const c1 = await openWs(srv.url, b.id, b.token);
  await c0.next('presence', 8000, m => m.online[1] === true);
  c1.close();
  const p = await c0.next('presence', 8000, m => m.online[1] === false);
  assert.equal(p.online[0], true);
  c0.close();
});

test('pes ve rövanş: ikisi de isteyince yeni oyun', async () => {
  const { a, b } = await roomPair();
  const c0 = await openWs(srv.url, a.id, a.token);
  const c1 = await openWs(srv.url, b.id, b.token);
  const first = await c0.next('state');
  await c1.next('state');
  const r = await request(c1, { a: 'resign' });
  assert.equal(r.t, 'ack');
  const over = await c0.next('state', 8000, m => m.p.view.over);
  assert.equal(over.p.view.reason, 'resign');
  assert.equal(over.p.view.winner, 0);
  await request(c0, { a: 'rematch' });
  await request(c1, { a: 'rematch' });
  const fresh = await c0.next('state', 8000, m => !m.p.view.over);
  assert.notEqual(fresh.p.view.gameId, first.p.view.gameId);
  c0.close(); c1.close();
});
