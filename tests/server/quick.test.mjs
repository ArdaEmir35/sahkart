import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer, http, openWs } from './harness.mjs';
import { request } from './play.mjs';

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.stop(); });
const quick = tc => http(srv.url, '/api/quick', { tc }).then(r => r.body);

test('aynı süre ayarındaki iki oyuncu eşleşir', async () => {
  const a = await quick('180+2');
  assert.equal(a.status, 'waiting');
  assert.match(a.id, /^Q[0-9a-f]{10}$/);
  assert.equal(a.side, 0);
  const ca = await openWs(srv.url, a.id, a.token);
  const b = await quick('180+2');
  assert.equal(b.side, 1);
  assert.equal(b.id, a.id);
  const s = await ca.next('state', 8000, m => m.p.status === 'playing');
  assert.equal(s.p.view.over, false);
  ca.close();
});

test('farklı süre ayarları eşleşmez', async () => {
  const c = await quick('60+2');
  const cc = await openWs(srv.url, c.id, c.token);
  const d = await quick('600+0');
  assert.equal(d.status, 'waiting');
  assert.notEqual(d.id, c.id);
  cc.close();
  await http(srv.url, '/api/quick', { tc: '60+2' }); // kuyruğu temizlemek için eşleşir
});

test('bağlantısı kopmuş bekleyen oyuncu atlanır', async () => {
  const e = await quick('300+0');
  await sleep(5500); // bekleme payı geçsin; E hiç bağlanmadı
  const f = await quick('300+0');
  assert.equal(f.status, 'waiting');
  assert.notEqual(f.id, e.id);
  const fc = await openWs(srv.url, f.id, f.token);
  const g = await quick('300+0');
  assert.equal(g.id, f.id); // sıradaki gerçekten bekleyen F ile eşleşir
  fc.close();
});

test('yeni bekleyen oyuncu bağlanmadan da eşleşebilir (bekleme payı)', async () => {
  const h = await quick('900+10');
  const i = await quick('900+10');
  assert.equal(i.id, h.id);
  const hc = await openWs(srv.url, h.id, h.token);
  const s = await hc.next('state');
  assert.equal(s.p.status, 'playing');
  hc.close();
});

test('iptal eden oyuncu eşleşmez', async () => {
  const j = await quick('600+5');
  const jc = await openWs(srv.url, j.id, j.token);
  await jc.next('state');
  await request(jc, { a: 'cancel' });
  const s = await jc.next('state', 8000, m => m.p.status === 'cancelled');
  assert.equal(s.p.status, 'cancelled');
  const k = await quick('600+5');
  assert.equal(k.status, 'waiting');
  assert.notEqual(k.id, j.id);
  jc.close();
});

test('hızlı maçta serbest yazı kapalı', async () => {
  const a = await quick('300+3');
  const ca = await openWs(srv.url, a.id, a.token);
  const b = await quick('300+3');
  const cb = await openWs(srv.url, b.id, b.token);
  const p = await ca.next('presence', 8000, m => m.online[1]);
  assert.equal(p.textChat, false);
  const r = await request(ca, { a: 'chat', kind: 'text', value: 'hey' });
  assert.equal(r.code, 'chatTextOff');
  ca.close(); cb.close();
});

test('aynı anda gelen iki istek sırada kaybolmaz', async () => {
  const [a, b] = await Promise.all([quick('0'), quick('0')]);
  const sockets = [await openWs(srv.url, a.id, a.token), await openWs(srv.url, b.id, b.token)];
  if (a.id !== b.id) {
    const c = await quick('0');
    const d = await quick('0');
    assert.deepEqual([c.id, d.id].sort(), [a.id, b.id].sort()); // ikisi de sıradaydı
  }
  sockets.forEach(s => s.close());
});

test('atlanan oyuncu geri bağlanınca yeniden sıraya girer', async () => {
  const e = await quick('900+10');
  await sleep(5500); // E bağlanmadı: bayat sayılır
  const f = await quick('900+10');
  assert.notEqual(f.id, e.id);
  const fc = await openWs(srv.url, f.id, f.token);
  const ec = await openWs(srv.url, e.id, e.token); // E geri geldi
  await ec.next('state');
  const g = await quick('900+10');
  assert.equal(g.id, f.id);
  const h = await quick('900+10');
  assert.equal(h.id, e.id);
  fc.close(); ec.close();
});
