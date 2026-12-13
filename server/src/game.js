// GameRoom Durable Object: bir online oyun. Oyun durumu burada tutulur, her hamle burada doğrulanır,
// iki oyuncuya kendi WebSocket'inden kendi görebileceği durum gönderilir (rakibin eli gizli).
import { DurableObject } from 'cloudflare:workers';
import Core from './shared/core.js';

const MAX_WS_MESSAGE = 4096;

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.meta = null;   // { id, kind, tc, tokens:[t0,t1], status, rematch:[b,b], version, updatedAt }
    this.state = null;  // Core oyun durumu
    ctx.blockConcurrencyWhile(async () => {
      this.meta = (await ctx.storage.get('meta')) || null;
      this.state = (await ctx.storage.get('state')) || null;
    });
  }

  // ---------- Worker'dan çağrılanlar (RPC) ----------
  async init({ id, kind, tc, token0 }) {
    if (this.meta) return { error: 'exists' };
    this.meta = { id, kind, tc, tokens: [token0, null], status: 'waiting', rematch: [false, false], version: 0, updatedAt: Date.now() };
    this.state = null;
    await this.save();
    return { ok: true };
  }

  async join({ token1 }) {
    const m = this.meta;
    if (!m || m.status === 'cancelled') return { error: 'noRoom' };
    if (m.tokens[1] || m.status !== 'waiting') return { error: 'roomFull' };
    if (m.kind === 'quick' && !this.sockets(0).length) return { error: 'stale' };
    m.tokens[1] = token1;
    m.status = 'playing';
    this.state = Core.newGame(m.tc);
    await this.commit();
    return { ok: true };
  }

  async cancel() {
    if (this.meta && this.meta.status === 'waiting') { this.meta.status = 'cancelled'; await this.commit(); }
    return { ok: true };
  }

  // ---------- WebSocket bağlantısı ----------
  async fetch(request) {
    const url = new URL(request.url);
    const token = url.searchParams.get('token') || '';
    const m = this.meta;
    const side = m && token.length >= 20 ? m.tokens.indexOf(token) : -1;
    if (side < 0) return new Response('unauthorized', { status: 401 });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });

    // Aynı oyuncunun eski bağlantısı (ör. başka sekme) kapatılır: bir taraf = tek koltuk
    for (const old of this.sockets(side)) { try { old.close(4000, 'replaced'); } catch (_) { /* kapalı */ } }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, ['side:' + side]);
    server.serializeAttachment({ side, app: url.searchParams.get('app') === '1' });
    this.sendTo(server, { t: 'state', p: this.payload(side) });  // bağlanınca hemen güncel durum
    this.broadcastPresence();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, data) {
    const { side } = ws.deserializeAttachment() || {};
    if (typeof data !== 'string' || data.length > MAX_WS_MESSAGE) return this.sendTo(ws, { t: 'err', rid: null, code: 'badRequest' });
    let msg;
    try { msg = JSON.parse(data); } catch (_) { return this.sendTo(ws, { t: 'err', rid: null, code: 'badRequest' }); }
    const rid = msg.rid ?? null;
    const reply = res => this.sendTo(ws, res.error ? { t: 'err', rid, code: res.error } : { t: 'ack', rid, p: res.p });
    reply(await this.handle(side, msg));
  }

  async webSocketClose(ws, code, reason) {
    try { ws.close(code === 1005 ? 1000 : code, reason); } catch (_) { /* zaten kapalı */ }  // kapanışı karşıla
    this.broadcastPresence(ws);
  }
  async webSocketError(ws) { this.broadcastPresence(ws); }

  // ---------- oyuncu eylemleri ----------
  async handle(side, msg) {
    const m = this.meta;
    if (!m) return { error: 'notFound' };
    switch (msg.a) {
      case 'sync':
        return { p: this.payload(side) };
      case 'cancel':
        if (m.status === 'waiting') { m.status = 'cancelled'; await this.commit(); }
        return { p: this.payload(side) };
      case 'rematch': {
        if (!this.state || !this.state.over) return { error: 'notOver' };
        m.rematch[side] = true;
        if (m.rematch[0] && m.rematch[1]) {
          this.state = Core.newGame(m.tc);
          m.rematch = [false, false];
          m.status = 'playing';
        }
        await this.commit();
        return { p: this.payload(side) };
      }
      case 'play': case 'draw': case 'pass': case 'resign': {
        if (!this.state || m.status === 'waiting' || m.status === 'cancelled') return { error: 'notStarted' };
        const err = Core.act(this.state, side, { action: msg.a, cardId: msg.cardId, move: msg.move || null, color: msg.color });
        if (err) return { error: err };
        m.status = this.state.over ? 'over' : 'playing';
        await this.commit();
        return { p: this.payload(side) };
      }
    }
    return { error: 'unknown' };
  }

  // ---------- yardımcılar ----------
  payload(side) {
    const m = this.meta;
    return { id: m.id, side, status: m.status, rematch: m.rematch, v: m.version, view: this.state ? Core.viewFor(this.state, side) : null };
  }

  sockets(side) {
    return this.ctx.getWebSockets('side:' + side).filter(ws => ws.readyState === 1);
  }

  sendTo(ws, obj) { try { ws.send(JSON.stringify(obj)); } catch (_) { /* bağlantı kapanmış */ } }

  // Durumu kaydet, sürümü artır, iki oyuncuya kendi görünümünü gönder
  async commit() {
    this.meta.version++;
    this.meta.updatedAt = Date.now();
    await this.save();
    for (const side of [0, 1]) for (const ws of this.sockets(side)) this.sendTo(ws, { t: 'state', p: this.payload(side) });
  }

  async save() {
    await this.ctx.storage.put({ meta: this.meta, state: this.state });
  }

  presence(exclude) {
    const live = side => this.sockets(side).filter(ws => ws !== exclude);
    const online = [live(0).length > 0, live(1).length > 0];
    const app = [0, 1].some(side => live(side).some(ws => (ws.deserializeAttachment() || {}).app));
    return { t: 'presence', online, textChat: this.meta.kind === 'room' && !app };
  }

  broadcastPresence(exclude) {
    if (!this.meta) return;
    const msg = this.presence(exclude);
    for (const side of [0, 1]) for (const ws of this.sockets(side)) if (ws !== exclude) this.sendTo(ws, msg);
  }
}
