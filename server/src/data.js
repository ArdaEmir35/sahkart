// Anonim istatistik ve geri bildirim (D1). Sadece ekleme var; okuma ucu yok.
const s = (v, max, min = 0) => (typeof v === 'string' && v.length >= min && v.length <= max ? v : undefined);
const opt = (v, max) => (v == null || v === '' ? null : s(v, max));
const jsonText = (v, max) => {
  if (v == null) return '{}';
  if (typeof v !== 'object' || Array.isArray(v)) return undefined;
  const t = JSON.stringify(v);
  return t.length <= max ? t : undefined;
};

// Bir olayı doğrula; geçersizse null
export function eventRow(e) {
  if (!e || typeof e !== 'object') return null;
  const row = {
    anon_id: s(e.anon_id, 40, 8),
    session_id: opt(e.session_id, 40),
    event: typeof e.event === 'string' && /^[a-z_]{2,40}$/.test(e.event) ? e.event : undefined,
    props: jsonText(e.props, 2000),
    lang: opt(e.lang, 5),
    platform: opt(e.platform, 20),
    app_ver: opt(e.app_ver, 20),
  };
  return Object.values(row).includes(undefined) ? null : row;
}

export function feedbackRow(f) {
  if (!f || typeof f !== 'object' || typeof f.message !== 'string') return null;
  const message = f.message.trim();
  const row = {
    anon_id: opt(f.anon_id, 40),
    message: s(message, 2000, 1),
    contact: opt(f.contact, 200),
    lang: opt(f.lang, 5),
    context: jsonText(f.context, 2000),
  };
  return Object.values(row).includes(undefined) ? null : row;
}

export async function insertEvents(env, list) {
  if (!Array.isArray(list) || !list.length || list.length > 50) return false;
  const rows = list.map(eventRow);
  if (rows.includes(null)) return false;
  const stmt = env.DB.prepare('INSERT INTO events (anon_id, session_id, event, props, lang, platform, app_ver) VALUES (?, ?, ?, ?, ?, ?, ?)');
  await env.DB.batch(rows.map(r => stmt.bind(r.anon_id, r.session_id, r.event, r.props, r.lang, r.platform, r.app_ver)));
  return true;
}

export async function insertFeedback(env, f) {
  const r = feedbackRow(f);
  if (!r) return false;
  await env.DB.prepare('INSERT INTO feedback (anon_id, message, contact, lang, context) VALUES (?, ?, ?, ?, ?)')
    .bind(r.anon_id, r.message, r.contact, r.lang, r.context).run();
  return true;
}

// Gizlilik sayfasındaki saklama süreleri: istatistik 13 ay, geri bildirim 24 ay
export async function retention(env) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM events WHERE created_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-13 months')"),
    env.DB.prepare("DELETE FROM feedback WHERE created_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-24 months')"),
  ]);
}
