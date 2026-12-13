import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { startServer, http, d1 } from './harness.mjs';

let srv;
before(async () => { srv = await startServer(); d1('DELETE FROM events'); d1('DELETE FROM feedback'); });
after(async () => { await srv.stop(); });

const KEY = crypto.randomUUID();
const ev = (event, extra = {}) => ({ anon_id: 'testanon01', session_id: 's1', event, props: { a: 1 }, lang: 'tr', platform: 'web', app_ver: 'test', ...extra });

test('geçerli olay grubu kaydedilir', async () => {
  const r = await http(srv.url, '/api/events', [ev('app_open'), ev('game_start'), ev('game_end')]);
  assert.equal(r.status, 204);
  assert.equal(d1("SELECT count(*) AS n FROM events WHERE anon_id='testanon01'")[0].n, 3);
});

test('geçersiz olaylar reddedilir', async () => {
  assert.equal((await http(srv.url, '/api/events', [ev('DROP TABLE')])).status, 400);
  assert.equal((await http(srv.url, '/api/events', Array(51).fill(ev('app_open')))).status, 400);
  assert.equal((await http(srv.url, '/api/events', [ev('app_open', { props: { x: 'y'.repeat(2100) } })])).status, 400);
  assert.equal((await http(srv.url, '/api/events', [ev('app_open', { anon_id: 'short' })])).status, 400);
  assert.equal((await http(srv.url, '/api/events', 'not json')).status, 400);
});

test('geri bildirim kaydedilir, boş mesaj reddedilir', async () => {
  const ok = await http(srv.url, '/api/feedback', { message: 'Test mesajı', contact: null, lang: 'tr', context: { mode: 'bot' } });
  assert.equal(ok.status, 204);
  assert.equal(d1("SELECT count(*) AS n FROM feedback WHERE message='Test mesajı'")[0].n, 1);
  const bad = await http(srv.url, '/api/feedback', { message: '   ', lang: 'tr' });
  assert.equal(bad.status, 400);
});

test('geri bildirim hız sınırı: dakikada 3', async () => {
  const send = () => http(srv.url, '/api/feedback', { message: 'sınır', lang: 'tr' }, { testKey: 'fb-limit-' + KEY });
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push((await send()).status);
  assert.deepEqual(codes, [204, 204, 204, 429]);
});

test('veriler dışarıdan okunamaz', async () => {
  assert.equal((await http(srv.url, '/api/events')).status, 404);
  assert.equal((await http(srv.url, '/api/feedback')).status, 404);
});

test('saklama süresi: eski kayıtlar gece görevinde silinir', async () => {
  d1("INSERT INTO events (created_at, anon_id, event, props) VALUES ('2020-01-01T00:00:00.000Z', 'oldanon001', 'app_open', '{}')");
  d1("INSERT INTO feedback (created_at, message) VALUES ('2020-01-01T00:00:00.000Z', 'eski')");
  const r = await fetch(srv.url + '/__scheduled?cron=17+3+*+*+*');
  assert.equal(r.status, 200);
  assert.equal(d1("SELECT count(*) AS n FROM events WHERE anon_id='oldanon001'")[0].n, 0);
  assert.equal(d1("SELECT count(*) AS n FROM feedback WHERE message='eski'")[0].n, 0);
  assert.ok(d1("SELECT count(*) AS n FROM events WHERE anon_id='testanon01'")[0].n > 0);
});

test('rapor sorguları hatasız çalışır', () => {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'sahkart', '--local', '--json', '--file', 'reports.sql'], { cwd: new URL('../../server', import.meta.url).pathname, encoding: 'utf8' });
  assert.ok(JSON.parse(out).length >= 6);
});
