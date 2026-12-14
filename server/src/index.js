// Şahkart / Chromate online sunucusu (Cloudflare Worker)
import { corsHeaders, json, readJson } from './http.js';
import { newToken, newRoomCode, isRoomId, isQuickId, normTC } from './ids.js';
import { insertEvents, insertFeedback, retention } from './data.js';
import { allow } from './limits.js';
export { GameRoom } from './game.js';
export { Lobby } from './lobby.js';

const room = (env, id) => env.GAME.get(env.GAME.idFromName(id));

async function createRoom(request, env) {
  const body = (await readJson(request)) || {};
  const tc = normTC(body.tc);
  const token = newToken();
  for (let i = 0; i < 6; i++) {
    const id = newRoomCode();
    const r = await room(env, id).init({ id, kind: 'room', tc, token0: token });
    if (r.ok) return json({ id, side: 0, token, status: 'waiting' }, 200, request);
  }
  return json({ error: 'createFailed' }, 503, request);
}

async function joinRoom(request, env) {
  const body = (await readJson(request)) || {};
  const id = String(body.code || '').trim().toUpperCase();
  if (!isRoomId(id)) return json({ error: 'noRoom' }, 404, request);
  const token = newToken();
  const r = await room(env, id).join({ token1: token });
  if (r.error) return json({ error: r.error === 'stale' ? 'noRoom' : r.error }, 409, request);
  return json({ id, side: 1, token }, 200, request);
}

async function quickMatch(request, env) {
  const body = (await readJson(request)) || {};
  const r = await env.LOBBY.get(env.LOBBY.idFromName('lobby')).quick({ tc: body.tc });
  return json(r, r.error ? 503 : 200, request);
}

const LIMITED = { '/api/room': 'RL_LOBBY', '/api/join': 'RL_LOBBY', '/api/quick': 'RL_LOBBY', '/api/events': 'RL_EVENTS', '/api/feedback': 'RL_FEEDBACK' };

async function events(request, env) {
  const ok = await insertEvents(env, await readJson(request));
  return ok ? new Response(null, { status: 204, headers: corsHeaders(request) }) : json({ error: 'badRequest' }, 400, request);
}

async function feedback(request, env) {
  const ok = await insertFeedback(env, await readJson(request));
  return ok ? new Response(null, { status: 204, headers: corsHeaders(request) }) : json({ error: 'badRequest' }, 400, request);
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(retention(env));
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(request) });
    if (request.method === 'POST' && LIMITED[p] && !(await allow(env, request, LIMITED[p]))) return json({ error: 'rateLimited' }, 429, request);
    if (p === '/api/health') return json({ ok: true }, 200, request);
    if (p === '/ws') {
      const id = url.searchParams.get('id') || '';
      if (!isRoomId(id) && !isQuickId(id)) return new Response('not found', { status: 404 });
      return room(env, id).fetch(request);
    }
    if (request.method === 'POST' && p === '/api/room') return createRoom(request, env);
    if (request.method === 'POST' && p === '/api/join') return joinRoom(request, env);
    if (request.method === 'POST' && p === '/api/quick') return quickMatch(request, env);
    if (request.method === 'POST' && p === '/api/events') return events(request, env);
    if (request.method === 'POST' && p === '/api/feedback') return feedback(request, env);
    return json({ error: 'notFound' }, 404, request);
  },
};
