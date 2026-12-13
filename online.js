// Online mod: Şahkart sunucusuyla (Cloudflare) konuşur.
// Oda kurma / katılma / hızlı eşleşme HTTP ile; oyun içi her şey (hamle, durum, sohbet, kim bağlı)
// tek bir kalıcı WebSocket bağlantısıyla. Bağlantı koparsa kendiliğinden yeniden bağlanır.
const Online = (() => {
  // Sunucu adresi config.json'dan okunur; böylece sunucu değişse de uygulama güncellemesi gerekmez
  const DEFAULT_URL = 'https://sahkart-server.sahkart.workers.dev';
  const APP_CONFIG_URL = 'https://ardaemir35.github.io/sahkart/config.json';
  const STORE = 'sahkart-session', K_SERVER = 'sahkart-server';
  const NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  const HTTP_ACTIONS = { create: '/api/room', join: '/api/join', quick: '/api/quick' };
  const REPLACED = 4000, EXPIRED = 4001; // sunucunun kapatma kodları: başka sekmede açıldı / oyun silindi

  let serverUrl = localStorage.getItem(K_SERVER) || DEFAULT_URL;
  const ready = (async () => {
    try {
      const r = await fetch(NATIVE ? APP_CONFIG_URL : 'config.json', { cache: 'no-store' });
      const c = await r.json();
      if (c && typeof c.server === 'string' && /^https?:\/\//.test(c.server)) {
        serverUrl = c.server.replace(/\/$/, '');
        localStorage.setItem(K_SERVER, serverUrl);
      }
    } catch (_) { /* çevrimdışı: son bilinen adres ya da varsayılan */ }
  })();

  let ws = null, session = null, handlers = {}, active = false, live = false;
  let retry = 0, retryTimer = null, rid = 1;
  const pending = new Map(); // istek no -> yanıtı bekleyen fonksiyon
  let openWaiters = [];

  const available = () => typeof fetch === 'function' && typeof WebSocket === 'function';

  // Sunucuya istek: { action, ... } -> yanıt (hata varsa { error })
  async function call(body) {
    await ready;
    const path = HTTP_ACTIONS[body.action];
    if (path) {
      try {
        const r = await fetch(serverUrl + path, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        return await r.json();
      } catch (_) { return { error: 'network' }; }
    }
    // Oyun içi eylemler bağlantıdan gider; 'state'/'wait' güncel durumu ister
    const { action, ...rest } = body;
    const a = action === 'state' || action === 'wait' ? 'sync' : action;
    if (!(await waitOpen())) return { error: 'network' };
    return send({ ...rest, a });
  }

  function send(msg) {
    return new Promise(resolve => {
      const id = rid++;
      const timer = setTimeout(() => { pending.delete(id); resolve({ error: 'network' }); }, 10000);
      pending.set(id, res => { clearTimeout(timer); resolve(res); });
      try { ws.send(JSON.stringify({ rid: id, ...msg })); } catch (_) { pending.delete(id); clearTimeout(timer); resolve({ error: 'network' }); }
    });
  }

  // Bağlantı açık değilse açılmasını bekle (en fazla 10 sn)
  function waitOpen() {
    if (ws && ws.readyState === 1) return Promise.resolve(true);
    if (!active || !session) return Promise.resolve(false);
    if (!ws || ws.readyState > 1) connect(true);
    return new Promise(resolve => {
      const w = ok => { clearTimeout(timer); resolve(ok); };
      const timer = setTimeout(() => { openWaiters = openWaiters.filter(x => x !== w); resolve(false); }, 10000);
      openWaiters.push(w);
    });
  }

  // Oturum hem sekmeye (sessionStorage) hem cihaza (localStorage) kaydedilir:
  // sekme yenilenince sekmedeki, uygulama kapanıp açılınca cihazdaki kullanılır.
  function saveSession(s) {
    session = s;
    for (const st of [sessionStorage, localStorage]) {
      if (s) st.setItem(STORE, JSON.stringify(s)); else st.removeItem(STORE);
    }
  }
  function storedSession(tabOnly = false) {
    const read = st => { try { return JSON.parse(st.getItem(STORE)); } catch (_) { return null; } };
    return read(sessionStorage) || (tabOnly ? null : read(localStorage));
  }

  // h = { onState(payload), onChat(msg), onPresence(opponentOnline, {textChat}), onLive(bool) }
  function listen(s, h) {
    stop();
    saveSession({ id: s.id, token: s.token, side: s.side });
    handlers = h;
    active = true;
    connect(true);
  }

  async function connect(now = false) {
    clearTimeout(retryTimer);
    if (!active || !session) return;
    if (!now) { retryTimer = setTimeout(() => connect(true), Math.min(8000, 500 * 2 ** retry++)); return; }
    await ready;
    if (!active || !session || (ws && ws.readyState <= 1)) return;
    const s = session;
    const sock = new WebSocket(serverUrl.replace(/^http/, 'ws') + '/ws?id=' + encodeURIComponent(s.id)
      + '&token=' + encodeURIComponent(s.token) + (NATIVE ? '&app=1' : ''));
    ws = sock;
    sock.onopen = () => {
      if (ws !== sock) return;
      live = true; retry = 0;
      handlers.onLive && handlers.onLive(true);
      openWaiters.splice(0).forEach(w => w(true));
    };
    sock.onmessage = e => {
      if (ws !== sock) return;
      let m;
      try { m = JSON.parse(e.data); } catch (_) { return; }
      if (m.t === 'state') handlers.onState && handlers.onState(m.p);
      else if (m.t === 'chat') handlers.onChat && handlers.onChat(m.msg);
      else if (m.t === 'presence') handlers.onPresence && handlers.onPresence(!!m.online[1 - s.side], { textChat: !!m.textChat });
      else if ((m.t === 'ack' || m.t === 'err') && pending.has(m.rid)) {
        const done = pending.get(m.rid);
        pending.delete(m.rid);
        done(m.t === 'ack' ? m.p : { error: m.code });
      }
    };
    sock.onclose = e => {
      if (ws !== sock) return;
      ws = null;
      const wasLive = live;
      live = false;
      if (wasLive) handlers.onLive && handlers.onLive(false);
      pending.forEach(done => done({ error: 'network' }));
      pending.clear();
      // Başka sekmede/cihazda açıldıysa ya da oyun silindiyse yeniden bağlanma (sekmeler koltuğu kapışmasın)
      if (e.code === REPLACED || e.code === EXPIRED) { active = false; openWaiters.splice(0).forEach(w => w(false)); return; }
      connect(false);
    };
  }

  // Güncel durumu iste; bağlantı kopuksa hemen yeniden bağlan (ör. uygulama öne gelince)
  async function poll() {
    if (!session || !active) return;
    if (!ws || ws.readyState > 1) { retry = 0; connect(true); return; }
    if (ws.readyState !== 1) return;
    const res = await send({ a: 'sync' });
    if (session && active && !res.error) handlers.onState && handlers.onState(res);
  }

  function stop() {
    clearTimeout(retryTimer);
    active = false;
    live = false;
    const sock = ws;
    ws = null;
    if (sock) { try { sock.close(1000); } catch (_) { /* kapalı */ } }
    pending.forEach(done => done({ error: 'network' }));
    pending.clear();
    openWaiters.splice(0).forEach(w => w(false));
  }

  function leave() {
    stop();
    saveSession(null);
    handlers = {};
  }

  return {
    available, call, listen, stop, leave, poll, storedSession, ready,
    serverUrl: () => serverUrl,
    get session() { return session; },
    get live() { return live; },
    get active() { return active; },
  };
})();
