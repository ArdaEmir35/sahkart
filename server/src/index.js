// Şahkart / Chromate online sunucusu (Cloudflare Worker)
import { corsHeaders, json } from './http.js';
export { GameRoom } from './game.js';
export { Lobby } from './lobby.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(request) });
    if (url.pathname === '/api/health') return json({ ok: true }, 200, request);
    return json({ error: 'notFound' }, 404, request);
  },
};
