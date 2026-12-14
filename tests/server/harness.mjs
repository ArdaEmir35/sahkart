// Sunucu testleri için ortak düzenek: yerel `wrangler dev` başlatır (ya da SERVER_URL'i kullanır),
// HTTP ve WebSocket yardımcıları sağlar.
import { spawn, execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 8799;
export const ORIGIN = 'http://localhost:8766';

export async function startServer() {
  if (process.env.SERVER_URL) return { url: process.env.SERVER_URL.replace(/\/$/, ''), stop: async () => {}, remote: true };
  const url = `http://127.0.0.1:${PORT}`;
  // Yerel veritabanı şeması (tekrar çalıştırmak güvenli)
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'sahkart', '--local', '--file', 'schema.sql'], { cwd: path.join(ROOT, 'server'), stdio: 'ignore' });
  const child = spawn('npx', ['wrangler', 'dev', '--local', '--port', String(PORT), '--ip', '127.0.0.1', '--test-scheduled',
    '--var', 'TEST_HOOKS:1', '--var', 'CLEANUP_MS:8000', '--show-interactive-dev-session=false'],
  { cwd: path.join(ROOT, 'server'), stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  let log = '';
  child.stdout.on('data', d => (log += d));
  child.stderr.on('data', d => (log += d));
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('wrangler dev çıktı:\n' + log);
    try { const r = await fetch(url + '/api/health'); if (r.ok) break; } catch (_) { /* henüz hazır değil */ }
    await sleep(300);
  }
  if (Date.now() >= deadline) { child.kill(); throw new Error('wrangler dev zamanında açılmadı:\n' + log); }
  return {
    url, remote: false, log: () => log,
    stop: async () => { child.kill('SIGTERM'); await sleep(300); },
  };
}

// Yerel D1 sorgusu (testlerde veriyi kontrol etmek için)
export function d1(sql) {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'sahkart', '--local', '--json', '--command', sql], { cwd: path.join(ROOT, 'server'), encoding: 'utf8' });
  return JSON.parse(out)[0].results;
}

// testKey: test modunda hız sınırı anahtarı (varsayılan: her istek ayrı, sınıra takılmaz)
export async function http(url, p, body, { method, origin = ORIGIN, headers = {}, testKey } = {}) {
  const r = await fetch(url + p, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Test-Key': testKey || crypto.randomUUID(), ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await r.text();
  let parsed = text;
  try { parsed = text ? JSON.parse(text) : null; } catch (_) { /* düz metin */ }
  return { status: r.status, body: parsed, headers: r.headers };
}

// WebSocket istemcisi: gelen mesajları biriktirir, `next(t)` sıradaki t tipindeki mesajı bekler
export function openWs(url, id, token, { app = false } = {}) {
  const wsUrl = url.replace(/^http/, 'ws') + `/ws?id=${encodeURIComponent(id)}&token=${encodeURIComponent(token)}${app ? '&app=1' : ''}`;
  const ws = new WebSocket(wsUrl);
  const messages = [];
  const used = new Set();   // tüketilmiş mesajların sırası
  const waiters = [];
  ws.addEventListener('message', e => {
    messages.push(JSON.parse(e.data));
    flush();
  });
  function flush() {
    for (let i = 0; i < waiters.length; i++) {
      const w = waiters[i];
      const idx = messages.findIndex((m, k) => !used.has(k) && w.match(m));
      if (idx >= 0) { waiters.splice(i--, 1); used.add(idx); w.resolve(messages[idx]); }
    }
  }
  const client = {
    ws, messages,
    // henüz okunmamış ilk eşleşen mesaj; t: tip ya da tip dizisi
    next(t, timeout = 8000, pred = () => true) {
      const types = Array.isArray(t) ? t : [t];
      return new Promise((resolve, reject) => {
        const w = { match: m => types.includes(m.t) && pred(m), resolve: m => { clearTimeout(timer); resolve(m); } };
        const timer = setTimeout(() => {
          waiters.splice(waiters.indexOf(w), 1);
          reject(new Error(`'${types}' mesajı gelmedi; okunmamışlar: ` + JSON.stringify(messages.filter((m, k) => !used.has(k))).slice(0, 600)));
        }, timeout);
        waiters.push(w);
        flush();
      });
    },
    send(obj) { ws.send(JSON.stringify(obj)); },
    close() { try { ws.close(); } catch (_) { /* zaten kapalı */ } },
    closed: new Promise(res => ws.addEventListener('close', e => res(e))),
  };
  return new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve(client), { once: true });
    ws.addEventListener('error', () => reject(new Error('WebSocket açılamadı: ' + wsUrl)), { once: true });
  });
}
