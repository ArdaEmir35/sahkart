// Lobby Durable Object (tek örnek): hızlı eşleşme kuyruğu, süre ayarına göre ayrı sıralar.
// Bekleyen her oyuncunun kendi GameRoom'u vardır; ikinci oyuncu gelince o odaya katılır.
// Her bekleyen ayrı bir kayıttır: `q:<tc>|<zaman>|<id>`. Bir kayıt, başka bir odaya istek atılmadan
// ÖNCE silinerek sahiplenilir; böylece aynı anda gelen istekler birbirinin kaydını ezemez.
import { DurableObject } from 'cloudflare:workers';
import { newToken, newQuickId, normTC } from './ids.js';

const keyOf = (tc, at, id) => `q:${tc}|${String(at).padStart(15, '0')}|${id}`;

export class Lobby extends DurableObject {
  async quick({ tc }) {
    tc = normTC(tc);
    const token = newToken();
    // Sıradaki bekleyenlerle eşleşmeyi dene; kopmuş/iptal olmuşları at
    for (;;) {
      const first = await this.ctx.storage.list({ prefix: `q:${tc}|`, limit: 1 });
      const [key] = [...first.keys()];
      if (!key) break;
      await this.ctx.storage.delete(key); // sahiplen (araya başka istek giremez)
      const id = key.split('|')[2];
      const r = await this.room(id).join({ token1: token });
      if (r.ok) return { id, side: 1, token };
    }
    const id = newQuickId();
    const init = await this.room(id).init({ id, kind: 'quick', tc, token0: token });
    if (!init.ok) return { error: 'quickFailed' };
    await this.ctx.storage.put(keyOf(tc, Date.now(), id), 1);
    return { id, side: 0, token, status: 'waiting' };
  }

  // Bekleyen oyuncu (yeniden) bağlandı: sırada değilse sona ekle
  async enqueue({ id, tc }) {
    tc = normTC(tc);
    const all = await this.ctx.storage.list({ prefix: `q:${tc}|` });
    if ([...all.keys()].some(k => k.endsWith('|' + id))) return { ok: true };
    await this.ctx.storage.put(keyOf(tc, Date.now(), id), 1);
    return { ok: true };
  }

  async drop({ id }) {
    const all = await this.ctx.storage.list({ prefix: 'q:' });
    const keys = [...all.keys()].filter(k => k.endsWith('|' + id));
    if (keys.length) await this.ctx.storage.delete(keys);
    return { ok: true };
  }

  room(id) { return this.env.GAME.get(this.env.GAME.idFromName(id)); }
}
