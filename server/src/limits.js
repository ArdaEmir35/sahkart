// IP başına hız sınırı. Cloudflare rate limiting bağlaması varsa onu, yoksa bellek içi sayaç kullanır.
const memory = new Map();

function memoryLimit(name, key, limit) {
  const now = Date.now(), k = name + ':' + key;
  const list = (memory.get(k) || []).filter(t => now - t < 60000);
  if (list.length >= limit) { memory.set(k, list); return false; }
  list.push(now);
  memory.set(k, list);
  if (memory.size > 10000) memory.clear();
  return true;
}

const LIMITS = { RL_LOBBY: 10, RL_EVENTS: 30, RL_FEEDBACK: 3 };

// true: izin ver, false: sınır aşıldı
export async function allow(env, request, name) {
  let key = request.headers.get('CF-Connecting-IP') || 'local';
  // Testlerde (TEST_HOOKS=1) her test kendi anahtarını seçebilir
  if (env.TEST_HOOKS === '1' && request.headers.get('X-Test-Key')) key = request.headers.get('X-Test-Key');
  const binding = env[name];
  if (binding && typeof binding.limit === 'function') {
    try { return (await binding.limit({ key })).success; } catch (_) { /* bağlama çalışmazsa belleğe düş */ }
  }
  return memoryLimit(name, key, LIMITS[name]);
}
