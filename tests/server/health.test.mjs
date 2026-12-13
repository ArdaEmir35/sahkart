import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, http } from './harness.mjs';

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.stop(); });

test('health ucu çalışır', async () => {
  const r = await http(srv.url, '/api/health');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
});

test('CORS: uygulama kökenine izin verir', async () => {
  const r = await http(srv.url, '/api/room', undefined, { method: 'OPTIONS', origin: 'capacitor://localhost' });
  assert.equal(r.headers.get('access-control-allow-origin'), 'capacitor://localhost');
});

test('CORS: yabancı kökene izin vermez', async () => {
  const r = await http(srv.url, '/api/room', undefined, { method: 'OPTIONS', origin: 'https://evil.example' });
  assert.equal(r.headers.get('access-control-allow-origin'), null);
});

test('bilinmeyen yol 404 notFound', async () => {
  const r = await http(srv.url, '/api/nope');
  assert.equal(r.status, 404);
  assert.deepEqual(r.body, { error: 'notFound' });
});
