// Lobby Durable Object (tek örnek): hızlı eşleşme kuyruğu, süre ayarına göre ayrı sıralar.
// Bekleyen her oyuncunun kendi GameRoom'u vardır; ikinci oyuncu gelince o odaya katılır.
import { DurableObject } from 'cloudflare:workers';
import { newToken, newQuickId, normTC } from './ids.js';

export class Lobby extends DurableObject {
  async quick({ tc }) {
    tc = normTC(tc);
    const key = 'q:' + tc;
    const queue = (await this.ctx.storage.get(key)) || [];
    const token = newToken();
    // Sıradaki bekleyenlerle eşleşmeyi dene; kopmuş/iptal olmuşları at
    while (queue.length) {
      const entry = queue.shift();
      const r = await this.room(entry.id).join({ token1: token });
      if (r.ok) {
        await this.ctx.storage.put(key, queue);
        return { id: entry.id, side: 1, token };
      }
    }
    const id = newQuickId();
    const init = await this.room(id).init({ id, kind: 'quick', tc, token0: token });
    if (!init.ok) return { error: 'quickFailed' };
    queue.push({ id, at: Date.now() });
    await this.ctx.storage.put(key, queue);
    return { id, side: 0, token, status: 'waiting' };
  }

  async drop({ id }) {
    const all = await this.ctx.storage.list({ prefix: 'q:' });
    for (const [key, queue] of all) {
      const next = queue.filter(e => e.id !== id);
      if (next.length !== queue.length) await this.ctx.storage.put(key, next);
    }
    return { ok: true };
  }

  room(id) { return this.env.GAME.get(this.env.GAME.idFromName(id)); }
}
