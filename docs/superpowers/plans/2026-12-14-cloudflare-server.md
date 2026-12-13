# Cloudflare Online Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the deleted Supabase backend with a Cloudflare Worker (Durable Objects + D1) so online play, chat, analytics and feedback work again, then remove Supabase entirely.

**Architecture:** One Worker `sahkart-server`. Each online game is a `GameRoom` Durable Object holding the authoritative `Core` state and both players' WebSockets (hibernation API). A single `Lobby` Durable Object pairs quick-match players. D1 database `sahkart` stores consented analytics and feedback. The client's `online.js` keeps its public API so `game.js` barely changes; it reads the server address from `config.json`.

**Tech Stack:** Cloudflare Workers (ES modules), Durable Objects (SQLite backend), D1, `wrangler` (devDependency), Node 26 built-in `node:test` + global `WebSocket` for server tests, vanilla JS client.

**Spec:** `docs/superpowers/specs/2026-12-13-cloudflare-server-design.md`

## Global Constraints

- Game rules live only in root `core.js` / `rules.js`; the server uses generated ES-module copies (`server/src/shared/`), never edited by hand.
- Ids sent to clients: room = 4 letters from `ABCDEFGHJKLMNPRSTUVYZ`; quick match = `Q` + 10 hex chars. `game.js` detects rooms with `id.length === 4`.
- Tokens: 40 hex chars, never sent to the other player, never in any `view`.
- Error responses are language-free codes `{error:'<code>'}`; existing codes in `i18n.js` (`notFound, notPlayer, busy, createFailed, noRoom, roomFull, joinFailed, quickFailed, notStarted, notOver, over, notTurn, alreadyDrew, mustDraw, noCard, onlyDrawn, illegal, noColor, badChat, chatTooFast`) keep their meaning; new: `chatTextOff`, `rateLimited`.
- Allowed time controls: `0, 60+2, 180+2, 300+0, 300+3, 600+0, 600+5, 900+10` (others → `0`).
- Chat: phrases `hi gl nice wow oops thanks think hurry gg rematch`; emojis `👍 😂 😮 😅 🔥 👏 😎 🤔 😢 ❤️`; free text ≤200 chars only in rooms and only when no player connected with `app=1`; 6 messages / 10 s per player.
- CORS allowed origins: `https://ardaemir35.github.io`, `capacitor://localhost`, `http://localhost:8766`.
- Body limit 16 KB (HTTP), 4 KB (WebSocket message); `/api/events` max 50 events per request.
- Retention: games deleted 2 days after last activity; events 13 months; feedback 24 months.
- Rate limits per IP per minute: `room/join/quick` 10, `events` 30, `feedback` 3 → HTTP 429 `{error:'rateLimited'}`.
- Never touch Supabase projects OVRA / Ovra-Test or any Supabase account.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A player reconnecting (page reload / app resume) mid-game must get the current state immediately and keep the same side; a second tab of the same player replaces the first socket, never creates a third seat.
2. The opponent's hand cards and tokens must never appear in any message sent to a player (state, presence, chat, errors).
3. A quick-match player who closed the app while waiting must not be paired with the next player (stale waiting entry is skipped).
4. Time control running out while both clients are offline must still end the game (alarm), and a later reconnect shows `reason: 'time'`.
5. Bot, tutorial and puzzles must still work with no network and with the server unreachable (no thrown errors on load).

Each item has a test in the owning task (Tasks 2, 2, 4, 3, 6).

---

### Task 1: Worker skeleton, shared core, test harness

**Files:**
- Create: `server/wrangler.jsonc`, `server/src/index.js`, `server/sync-shared.sh`, `tests/server/harness.mjs`, `tests/server/health.test.mjs`
- Modify: `package.json` (devDependency `wrangler`; scripts `server:dev`, `server:deploy`, `test:server`), `.gitignore` (`server/.wrangler/`, `server/src/shared/`)
- Delete later (Task 8): `supabase/`

**Interfaces:**
- Produces: `server/src/shared/core.js` / `rules.js` (generated; `export default Core` / `Rules`), Worker `fetch(request, env)` routing `/api/*` and `/ws`; `corsHeaders(request) → object`; `json(body, status, request) → Response`.
- Produces (tests): `startServer() → Promise<{url: string, stop(): Promise<void>}>` (runs `npx wrangler dev --local --port 8799` in `server/`, resolves when `GET /api/health` answers), `http(url, path, body?) → Promise<{status, body}>`, `openWs(url, id, token, {app?}) → Promise<Client>` where `Client` has `next(type) → Promise<msg>` (waits for next message with `t === type`), `send(obj)`, `close()`, `messages: object[]`.
- wrangler.jsonc: `name: "sahkart-server"`, `main: "src/index.js"`, `compatibility_date: "2026-12-01"`, durable_objects bindings `GAME → GameRoom`, `LOBBY → Lobby`, migration tag `v1` with `new_sqlite_classes: ["GameRoom","Lobby"]`, d1 binding `DB` (database_name `sahkart`, id filled in Task 8; use a placeholder id for local), `triggers.crons: ["17 3 * * *"]`, `ratelimits` bindings `RL_LOBBY` (10/60s), `RL_EVENTS` (30/60s), `RL_FEEDBACK` (3/60s).

- [ ] **Step 1:** Write `tests/server/health.test.mjs`: `GET /api/health` → 200 `{ok:true}`; `OPTIONS /api/room` with `Origin: capacitor://localhost` → `Access-Control-Allow-Origin: capacitor://localhost`; with `Origin: https://evil.example` → no allow-origin header; unknown path → 404 `{error:'notFound'}`.
- [ ] **Step 2:** Run `npm run test:server` → FAIL (no server).
- [ ] **Step 3:** Write `sync-shared.sh` (same output format as `supabase/sync-shared.sh`, target `server/src/shared/`), wrangler.jsonc, `index.js` with health, CORS, 404, body-size guard; export stub `GameRoom`/`Lobby` classes so wrangler starts. `test:server` = `sh server/sync-shared.sh && node --test tests/server/`.
- [ ] **Step 4:** Run `npm run test:server` → PASS.
- [ ] **Step 5:** Commit `"Sunucu iskeleti: Cloudflare Worker, ortak çekirdek, test düzeneği"`.

### Task 2: GameRoom — rooms, WebSocket play, hidden hands, reconnect

**Files:**
- Create: `server/src/game.js`, `tests/server/room.test.mjs`
- Modify: `server/src/index.js` (routes `/api/room`, `/api/join`, `/ws`)

**Interfaces:**
- Consumes: Task 1 harness and helpers; `Core.newGame(tc)`, `Core.act(S, side, a)`, `Core.viewFor(S, side)`, `Core.checkTimeout(S)`.
- Produces: `class GameRoom` (DO) with RPC methods `init({id, kind:'room'|'quick', tc, token0}) → {ok:true}|{error:'exists'}`, `join({token1}) → {ok:true}|{error:'noRoom'|'roomFull'|'stale'}` (`stale` when `kind==='quick'` and no side-0 socket is connected), `cancel() → {ok:true}`; `fetch(request)` handles `GET /ws?id&token&app` upgrade (401 on bad token).
- Produces HTTP: `POST /api/room {tc}` → `{id, side:0, token, status:'waiting'}`; `POST /api/join {code}` → `{id, side:1, token}` | `{error}`.
- Produces WS protocol (exact): client → `{rid, a:'play', cardId, move:{fr,fc,tr,tc}|null, color}` | `{rid, a:'draw'|'pass'|'resign'|'rematch'|'cancel'|'sync'}` | `{rid, a:'chat', kind:'phrase'|'emoji'|'text', value}`; server → `{t:'state', p:{id, side, status, rematch, v, view}}`, `{t:'ack', rid, p?}` (p = state payload for actions, `{msg}` for chat), `{t:'err', rid, code}`, `{t:'chat', msg:{id, from, kind, value, at}}`, `{t:'presence', online:[bool,bool], textChat:bool}`.
- Storage keys: `meta` `{id, kind, tc, tokens:[t0,t1|null], status, rematch:[b,b], version, updatedAt}`, `state` (Core state).

- [ ] **Step 1:** Write `tests/server/room.test.mjs`:
  - `room then join`: create → id matches `/^[A-HJ-NPR-VYZ]{4}$/`; join → side 1; second join → `{error:'roomFull'}`; join `ZZZZ` → `{error:'noRoom'}`.
  - `full game`: both sockets connect, each receives `state` with `view.hands[own].length === 7` and every opponent card having only key `id`; players loop `draw/pass/play` (first legal option from `Core.optionsFor`) until `over`; every `state` received by side X has no `kind`/`color`/`piece` on side `1-X` cards and never contains either token string.
  - `wrong turn` → `{t:'err', code:'notTurn'}`; `bad token` WS → HTTP 401.
  - `reconnect`: side 1 closes and reopens → first message is current `state` (same `gameId`, same hand ids); opening a second socket for side 0 closes the first.
  - `presence`: after side 1 disconnects, side 0 receives `presence.online[1] === false`.
  - `rematch`: after `resign`, both send `rematch` → new `state` with `over:false` and a new `gameId`.
- [ ] **Step 2:** Run `node --test tests/server/room.test.mjs` → FAIL.
- [ ] **Step 3:** Implement `GameRoom` and routes. Room code: up to 6 attempts calling `init` on `idFromName(code)` until not `exists` (an `over`/`cancelled` room older than 2 days counts as free). Use `ctx.acceptWebSocket(ws, ['side:'+n])`, `webSocketMessage`, `webSocketClose`; broadcast each side its own `viewFor`; `version++` per change.
- [ ] **Step 4:** Run room tests → PASS; rerun all server tests → PASS.
- [ ] **Step 5:** Commit `"GameRoom: oda kur/katıl, WebSocket oyun, gizli el, yeniden bağlanma"`.

### Task 3: GameRoom — clock alarm, cleanup, chat rules

**Files:**
- Modify: `server/src/game.js`
- Create: `tests/server/clock-chat.test.mjs`

**Interfaces:**
- Consumes: Task 2 `GameRoom`.
- Produces: `alarm()` handling two deadlines stored in `meta`: `clockAt` (ms when the running side's time ends; recomputed after every change while `status==='playing'` and clock exists) and `cleanupAt` (`updatedAt + 2 days`; on fire `storage.deleteAll()` and close sockets). Test hook: env var `TEST_FAST_CLEANUP=1` in `wrangler dev` makes cleanup 3 s.

- [ ] **Step 1:** Write tests:
  - `timeout with nobody connected`: room `tc:'60+2'`, join, both sockets close; set side 0 clock low via test-only action `{a:'_testSetClock', left:[1500,60000]}` (accepted only when `TEST_HOOKS=1`); wait 3 s; reconnect → `view.over === true`, `view.reason === 'time'`, `view.winner === 1`.
  - `chat`: phrase `gg` delivered to both as `{t:'chat'}`; emoji `🔥` ok; phrase `insult` → `err badChat`; text in room with both web → delivered; text when side 1 connected with `app=1` → `err chatTextOff` and both got `presence.textChat === false`; 7 messages in 1 s → 7th `err chatTooFast`; text value 250 chars → delivered truncated to 200.
  - `cleanup`: with `TEST_FAST_CLEANUP=1`, finished room after 4 s → reconnect returns 401 and join `{error:'noRoom'}`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement alarms (single `setAlarm` at `min(clockAt, cleanupAt)`), chat validation with in-object rate window, `textChat` rule from sockets' `app` attachment, test hooks behind env flags.
- [ ] **Step 4:** Run all server tests → PASS.
- [ ] **Step 5:** Commit `"GameRoom: sunucu tarafı süre bitişi, otomatik temizlik, sohbet kuralları"`.

### Task 4: Lobby — quick match

**Files:**
- Create: `server/src/lobby.js`, `tests/server/quick.test.mjs`
- Modify: `server/src/index.js` (route `POST /api/quick`)

**Interfaces:**
- Consumes: `GameRoom.init`, `GameRoom.join`, `GameRoom.cancel`.
- Produces: `class Lobby` (single instance `idFromName('lobby')`) with RPC `quick({tc}) → {id, side, token, status?}` and `drop({id})`; queue per `tc` of `{id, token0, at}`.
- Produces HTTP: `POST /api/quick {tc}` → matched `{id, side:1, token}` or waiting `{id, side:0, token, status:'waiting'}`.

- [ ] **Step 1:** Write tests:
  - `pair`: A quick `180+2` → waiting; A opens WS; B quick `180+2` → `{side:1, id === A.id}`; A receives `state` with `status:'playing'`.
  - `different tc not paired`: C `60+2` waiting, D `600+0` → waiting (different ids).
  - `stale skipped`: E quick, never opens WS (or closes it); F quick → F is waiting with a new id (not E's).
  - `cancel`: G waiting + WS, sends `{a:'cancel'}` → `state.status==='cancelled'`; H quick same tc → waiting (not paired with G).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement Lobby: on `quick`, pop entries for `tc` and try `join`; on `stale`/`roomFull` drop and continue; else create `Q`+10hex id, `init` with `kind:'quick'`, push to queue. `GameRoom` calls `Lobby.drop` on cancel.
- [ ] **Step 4:** Run all server tests → PASS.
- [ ] **Step 5:** Commit `"Lobi: hızlı eşleşme kuyruğu"`.

### Task 5: D1 analytics, feedback, rate limits, retention, reports

**Files:**
- Create: `server/schema.sql`, `server/reports.sql`, `server/src/data.js`, `tests/server/data.test.mjs`
- Modify: `server/src/index.js` (routes, `scheduled()` cron), `package.json` script `server:migrate:local` (`wrangler d1 execute sahkart --local --file server/schema.sql`)

**Interfaces:**
- Produces: `POST /api/events` body `[{anon_id, session_id, event, props, lang, platform, app_ver}]` → 204; `POST /api/feedback` `{anon_id?, message, contact?, lang, context}` → 204; invalid → 400 `{error:'badRequest'}`; limits → 429 `{error:'rateLimited'}`. `scheduled()` deletes events older than 13 months and feedback older than 24 months.
- Schema exactly as spec section "D1": columns, limits, indexes.
- `reports.sql`: six labelled queries — daily summary, retention (D1 / D1–7 / D7 %), tutorial funnel, games (from `game_end` events: mode, level, games, win %, avg secs, avg moves, by king/empty/time/resign), drop-offs (`game_abandon, quick_cancel, room_cancel, matched, room_join_fail`), latest 200 feedback.

- [ ] **Step 1:** Write tests (harness runs `server:migrate:local` first): valid batch → 204 and `SELECT count(*)` via `wrangler d1 execute --local --json` = batch size; event name `DROP TABLE` → 400; 51 events → 400; `props` > 2000 bytes → 400; feedback empty message → 400; 4 feedback in 1 minute → 4th 429; GET `/api/events` → 404 (no read path); `reports.sql` runs locally without SQL error.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement validation + inserts (prepared statements, `batch`), rate limiting via `env.RL_*` binding with in-memory fallback, cron cleanup, reports file.
- [ ] **Step 4:** Run all server tests → PASS.
- [ ] **Step 5:** Commit `"D1: istatistik ve geri bildirim, hız sınırları, saklama temizliği, raporlar"`.

### Task 6: Client — online.js over WebSocket, config.json, game.js glue

**Files:**
- Modify: `online.js` (rewrite), `game.js` (presence/textChat, app flag), `index.html` (remove supabase-js script), `tools/build-www.mjs` (remove vendor copy, add `config.json`), `sw.js` (remove supabase entry, add `config.json`, bump `VERSION` to `sahkart-v10`), `package.json` (remove `@supabase/supabase-js`)
- Create: `config.json` `{"server": "http://localhost:8799"}` (Task 8 sets the real URL)

**Interfaces:**
- Consumes: HTTP + WS protocol from Tasks 2–4.
- Produces (unchanged names): `Online.available() → true`, `Online.call(body) → Promise<object>` — `create/join/quick` go to HTTP; `play/draw/pass/resign/rematch/cancel/chat` go over WS with `rid` and resolve with the `ack` payload (`{...state payload}` or `{ok:true,msg}`) or `{error:code}`; `state` and `wait` send `sync` and resolve with the latest state payload; network failure → `{error:'network'}`. `Online.listen(session, handlers)` opens WS to `serverUrl()+'/ws?id&token'+(NATIVE?'&app=1':'')`, reconnects with backoff 0.5 s → 8 s, immediately on `visibilitychange` to visible; handlers `onState(p)`, `onChat(msg)`, `onPresence(oppOnline:boolean, info:{textChat:boolean})`, `onLive(bool)`. `Online.leave/stop/poll/storedSession/session/live/active` keep current behavior; session shape `{id, token, side}`.
- Produces: `Online.ready: Promise<void>` (loads `config.json`: same origin on web, `https://ardaemir35.github.io/sahkart/config.json` when `NATIVE`; caches last good URL in `localStorage['sahkart-server']`; falls back to built-in default), `Online.serverUrl() → string`.
- `game.js`: chat form shown only when `isRoom() && !NATIVE && textChatAllowed` (from presence); `err chatTextOff` shown via existing `errText`.

- [ ] **Step 1:** Start `npm run server:dev` and the web server (`python3 -m http.server 8766`). In the in-app browser run a two-tab script (as used earlier in this project): tab A create room, tab B join via `?oda=`, both autoplay to game end with no `flash` errors; reload tab B mid-game → same hand ids; chat phrase from B (TR) arrives in A (EN) as `Good luck!`; quick match between two fresh tabs pairs within 2 s. Expected now: FAIL (old online.js).
- [ ] **Step 2:** Implement the rewrite and glue.
- [ ] **Step 3:** Re-run the Step 1 script → all checks pass; also: with the Worker stopped, load the page → no console errors, bot game and a puzzle still playable; `grep -ri supabase index.html online.js analytics.js sw.js tools/build-www.mjs` → no matches.
- [ ] **Step 4:** Commit `"İstemci: WebSocket ile online mod, config.json ile sunucu adresi, Supabase kaldırıldı"`.

### Task 7: Client analytics and feedback to the Worker

**Files:**
- Modify: `analytics.js`, `privacy.html`

**Interfaces:**
- Consumes: `Online.ready`, `Online.serverUrl()`, `/api/events`, `/api/feedback`.
- Produces: `Analytics.track/flush/feedback` unchanged signatures; batches ≤50; `flush(true)` uses `fetch(..., {keepalive:true})`.

- [ ] **Step 1:** With local Worker + migrated local D1: consent yes, start/finish a bot game, send feedback; `wrangler d1 execute sahkart --local --command "select event from events"` shows `app_open, game_start, game_end, feedback_sent`; feedback row present. Expected now: FAIL.
- [ ] **Step 2:** Implement. Update `privacy.html` EN+TR "where stored" paragraph: Cloudflare (Workers/D1, EU location hint) instead of Supabase/Frankfurt; keep retention lines.
- [ ] **Step 3:** Re-run Step 1 → PASS.
- [ ] **Step 4:** Commit `"İstatistik ve geri bildirim Cloudflare'e"`.

### Task 8: Deploy, switch config, remove Supabase, live verification

**Files:**
- Modify: `server/wrangler.jsonc` (real D1 id), `config.json` (real URL), `online.js` (built-in default URL), memory note
- Delete: `supabase/` (whole folder)

- [ ] **Step 1:** `npx wrangler login` (owner approves in browser); `npx wrangler d1 create sahkart --location weur` → put id in wrangler.jsonc; `npx wrangler d1 execute sahkart --remote --file server/schema.sql`.
- [ ] **Step 2:** `npm run server:deploy` → note `https://sahkart-server.<sub>.workers.dev`; `curl <url>/api/health` → `{"ok":true}`; run `node --test tests/server/` against it with `SERVER_URL=<url>` (harness skips spawning when set; test hooks disabled so clock/cleanup tests are skipped).
- [ ] **Step 3:** Set `config.json` and the default in `online.js` to the URL; delete `supabase/`; commit `"Cloudflare sunucusu yayında; Supabase kaldırıldı"`; `git push`; wait for Pages build.
- [ ] **Step 4:** Live check on `https://ardaemir35.github.io/sahkart/`: two tabs room game to the end, quick match, chat, reload-resume; consent → one event visible via `wrangler d1 execute sahkart --remote --command "select count(*) from events"` then delete test rows by anon_id.
- [ ] **Step 5:** iOS: `npm run ios`, build to simulator, play a room game simulator ↔ web tab; free-text box hidden on both sides.
