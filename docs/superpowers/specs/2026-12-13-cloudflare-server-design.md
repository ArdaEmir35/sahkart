# Şahkart / Chromate — Online sunucuyu Cloudflare'e taşıma (tasarım)

Tarih: 2026-12-13 · Durum: onay bekliyor

## Neden

Şahkart'ın online modu (hızlı eşleşme, arkadaş odası, sohbet) ve anonim istatistik/geri bildirim
Supabase'teki bir projede çalışıyordu. O proje, Ovra'nın da bulunduğu Supabase organizasyonundaydı
ve artık yok (Supabase ücretsiz planı hesap başına 2 aktif proje veriyor; OVRA ve Ovra-Test bu
iki yeri kullanıyor). Şu an canlı sitede online mod, sohbet, istatistik ve geri bildirim çalışmıyor;
bot, eğitim ve bulmacalar çalışıyor (sunucu kullanmıyorlar).

Oyun App Store'a çıkacak. Sunucunun:
- Ovra'dan tamamen ayrı bir hesapta olması (sahibi Cloudflare hesabını açtı),
- uykuya geçmemesi (App Store incelemesi online modu her an deneyebilir),
- büyürse ucuza ölçeklenmesi gerekiyor.

Sahibi üç yolu (Cloudflare, Firebase, Supabase'e dönüş) karşılaştırdı ve Cloudflare'i,
Cloudflare içinde de "her oyun kendi Durable Object'i + WebSocket" yapısını (A) seçti.

## Hedefler

1. Online modun bugünkü tüm özellikleri Cloudflare üzerinde aynen çalışır:
   oda kur / kodla katıl / davet linki (`?oda=KOD`), hızlı eşleşme (süre ayarına göre),
   saat ve süre bitişi, pes etme, rövanş, sohbet (hazır mesaj + emoji her yerde; serbest yazı
   sadece arkadaş odalarında), rakip çevrimdışı göstergesi, sayfa yenilenince / uygulama
   yeniden açılınca oyuna geri dönme, sunucu hakemliği (rakibin eli gizli, her hamle sunucuda
   doğrulanır).
2. Anonim istatistik (izinli) ve geri bildirim Cloudflare'de toplanır; saklama süreleri
   gizlilik sayfasındakiyle aynı uygulanır (istatistik 13 ay, geri bildirim 24 ay, oyunlar 2 gün).
3. Uygulama (web + iOS) sunucu adresini dışarıdan okunan küçük bir ayar dosyasından alır;
   ileride sunucu değişirse App Store güncellemesi gerekmez.
4. Ücretsiz Cloudflare planında çalışır; bir maç yaklaşık 4-5 "istek" sayılacak şekilde
   (WebSocket mesajları 20:1 sayılır) tasarlanır.
5. Supabase bağımlılığı tamamen kalkar (supabase-js, Supabase adresleri, `supabase/` klasörü).

## Hedef olmayanlar

- Kullanıcı hesabı, sıralama, push bildirim, çökme raporu (sonraki sürümler).
- Firebase entegrasyonu.
- Eski Supabase verilerini taşımak (veri yok; proje silindi).
- Oyun kurallarını, botu, eğitimi, bulmacaları değiştirmek.

## Kesinlikle olmaması gerekenler (anti-hedefler)

- Ovra'ya veya Supabase hesabına herhangi bir dokunuş.
- Rakibin elini, desteyi veya diğer oyuncunun gizli kimliğini (token) istemciye sızdırmak.
- Sunucu yeniden yüklenince (deploy) devam eden oyunların kaybolması.
- Online mod çalışmazken bot/eğitim/bulmacanın da bozulması (internetsiz oyun sürmeli).
- App Store sürümünde serbest metin sohbetin açık olması (uygulamada kapalı kalır).

## Kısıtlar

- Oyun kuralları tek yerde: kökteki `core.js` ve `rules.js` (klasik script, global `Core`/`Rules`).
  Sunucu bunları değiştirmeden kullanır; sunucuya kopyası `supabase/sync-shared.sh` mantığıyla
  ES modülü olarak üretilir (betik yeni sunucu klasörüne taşınır).
- İstemci vanilla JS, build adımı yok (web). iOS için `tools/build-www.mjs` www/ üretir.
- Web: GitHub Pages (`https://ardaemir35.github.io/sahkart/`), iOS: Capacitor
  (`capacitor://localhost`), yerel geliştirme: `http://localhost:8766`. CORS bu üçüne açık olmalı.
- Hesaba erişim: `npx wrangler login` (tarayıcıda sahibinin onayı). Gizli anahtar istemciye girmez.
- Ücretsiz plan: günde 100.000 istek; Durable Object'ler SQLite depolamalı olmalı.

## Yaklaşımlar

- **A — Her oyun bir Durable Object + WebSocket (seçildi).** Hamle ve güncelleme aynı kalıcı
  bağlantıdan; maç başı ~4-5 istek; anlık; yoklama yok. En çok kod değişikliği (sunucu ve
  `online.js` yeniden), ~1 gün.
- **C — Bugünkü HTTP istekleri + sadece güncellemeler WebSocket'ten.** İstemcide daha az değişiklik
  ama maç başı ~40 istek (ücretsiz kotada A'nın onda biri). Seçilmedi.
- **B — Bugünkü sunucunun birebir kopyası + yoklama.** Kota birkaç saatte biter, gecikmeli. Elendi.

## Mimari (A)

### Bileşenler

```
server/                         (yeni; Cloudflare Worker projesi)
  wrangler.jsonc                Worker adı: sahkart-server; DO bağları; D1 bağı; cron
  src/index.js                  HTTP yönlendirme, CORS, D1 uçları, cron (saklama temizliği)
  src/game.js                   GameRoom Durable Object (bir oyun = bir nesne)
  src/lobby.js                  Lobby Durable Object (tek örnek: hızlı eşleşme kuyruğu)
  src/shared/core.js, rules.js  OTOMATİK: kökteki dosyalardan üretilir
  schema.sql                    D1 tabloları (events, feedback)
  reports.sql                   Rapor sorguları (günlük, geri dönüş, eğitim hunisi, oyunlar…)
  sync-shared.sh                core/rules kopyalama betiği
config.json                     (web kökü) { "server": "https://sahkart-server.<hesap>.workers.dev" }
```

### HTTP uçları (Worker)

| Uç | Gövde | Yanıt | Not |
|---|---|---|---|
| `POST /api/room` | `{tc}` | `{id, side:0, token, status:'waiting'}` | 4 harfli kod üretir; çakışırsa başka kod dener |
| `POST /api/join` | `{code}` | `{id, side:1, token}` veya `{error:'noRoom'\|'roomFull'}` | |
| `POST /api/quick` | `{tc}` | eşleşti: `{id, side:1, token}`; beklemede: `{id, side:0, token, status:'waiting'}` | Lobby DO'ya gider |
| `GET /ws?id=…&token=…` | — | WebSocket | GameRoom DO'ya yönlendirilir; token doğrulanır, yanlışsa 401 |
| `POST /api/events` | olay dizisi | 204 | D1 `events`; istemcinin izni varsa gönderilir |
| `POST /api/feedback` | `{message, contact?, lang, context}` | 204 | D1 `feedback` |

Hata yanıtları bugünkü gibi dilden bağımsız kod: `{error:'roomFull'}` vb. (istemci `i18n.js` ile çevirir).

### GameRoom (Durable Object)

- Kimlik: istemciye giden `id` bugünkü biçimde kalır — oda için 4 harfli kod (`ABCD`), hızlı maç
  için `Q` + 10 karakter. (`game.js` odayı `id.length === 4` ile tanıyor.) DO adı sunucuda bu
  `id`'den türetilir.
- Saklanan: `kind` ('room'|'quick'), `tc`, `tokens[2]`, `state` (Core durumu), `rematch[2]`,
  `version`, `status` ('waiting'|'playing'|'over'|'cancelled'), `updatedAt`.
- WebSocket Hibernation API; her soket `side` etiketiyle saklanır. Bir tarafın yeni bağlantısı
  eskisini kapatır (aynı oyuncu iki sekmede).
- İstemci → sunucu mesajları: `{rid, a:'play'|'draw'|'pass'|'resign'|'rematch'|'chat'|'cancel'|'sync', …}`
  (`rid`: istemcinin istek numarası; yanıt aynı `rid` ile döner).
- Sunucu → istemci: `{t:'state', p}` (p = bugünkü `payloadFor` biçimi: `id, side, status, rematch, v, view`),
  `{t:'ack', rid}` / `{t:'err', rid, code}`, `{t:'chat', msg}`, `{t:'presence', online:[bool,bool]}`.
- Her değişiklikten sonra iki oyuncuya kendi `viewFor` görünümü gönderilir (el gizliliği korunur).
- Bağlanınca sunucu hemen güncel `state` ve `presence` gönderir (geri dönme bu kadar).
- Saat: süreli oyunda sıradaki oyuncunun süresinin biteceği ana bir DO **alarmı** kurulur;
  alarm çalınca `Core.checkTimeout` ile oyun sunucuda biter (istemcinin bildirmesine gerek kalmaz).
- Sohbet: hazır mesaj/emoji listeleri bugünküyle aynı; serbest yazı sadece `kind==='room'`,
  200 karakter; hız sınırı (10 sn'de 6 mesaj) nesne içinde, artık güvenilir.
- Uygulamada serbest yazı: istemci bağlanırken platformunu bildirir (`/ws?...&app=1` uygulamadan).
  Odadaki oyunculardan **biri uygulamadaysa o odada serbest yazı iki taraf için de kapalıdır**:
  sunucu metin mesajını reddeder (`err: 'chatTextOff'`), `presence` mesajı `textChat:false`
  taşır ve web tarafı da yazı kutusunu gizler. Böylece uygulama kullanıcısı ne serbest yazı
  gönderir ne de görür (Apple'ın kullanıcı içeriği kuralı). Web–web odalarında bugünkü gibi açık.
- Temizlik: son etkinlikten 2 gün sonra alarm `storage.deleteAll()` yapar.

### Lobby (Durable Object, tek örnek)

- Süre ayarına göre bekleme kuyrukları. `quick` gelince aynı `tc`'de bekleyen biri varsa
  o oyunun GameRoom'una "ikinci oyuncu katıldı" çağrısı yapılır; GameRoom bekleyen oyuncunun
  soketi bağlı değilse reddeder, Lobby o kaydı atıp sıradakini dener; kimse yoksa yeni oyuncu
  kuyruğa yazılır (kendi bekleme GameRoom'u ile).
- Bekleyen oyuncu kendi GameRoom'una WebSocket ile bağlı bekler; eşleşince oraya `state` gelir.
- İptal: bekleyen oyuncu `cancel` gönderir; GameRoom 'cancelled' olur, Lobby kaydı atar.

### D1 (istatistik ve geri bildirim)

- Veritabanı adı `sahkart`, AB yerleşimi istenir (gizlilik sayfası "AB'de" diyor; mümkün değilse sayfa güncellenir).
- Tablolar (Supabase'teki kurulumun SQLite karşılığı; Worker ekleme öncesi aynı kuralları doğrular):
  - `events(id INTEGER PK, created_at TEXT, anon_id TEXT 8–40 kr, session_id ≤40, event TEXT ^[a-z_]{2,40}$,
    props TEXT(JSON) ≤2000 bayt, lang ≤5, platform ≤20, app_ver ≤20)`; indeksler: created_at, (anon_id, created_at), (event, created_at).
  - `feedback(id INTEGER PK, created_at TEXT, anon_id ≤40 (boş olabilir), message 1–2000 kr, contact ≤200,
    lang ≤5, context TEXT(JSON) ≤2000 bayt)`.
  - `/api/events` tek istekte en fazla 50 olay kabul eder.
- Worker günlük cron'u: events > 13 ay, feedback > 24 ay siler.
- Raporlar `server/reports.sql` içinde (Supabase'teki `reports.*` görünümlerinin aynısı, olaylardan
  hesaplanır): günlük özet, geri dönüş oranı (1. ve 7. gün), eğitim hunisi, oyun sonuçları
  (`game_end` olaylarından: mod/seviye, kazanma oranı, süre, hamle, bitiş şekli), yarıda bırakılanlar
  ve eşleşme bekleme süreleri, son geri bildirimler. `npx wrangler d1 execute sahkart --remote --file …`
  ile çalışır. Okuma ucu yok (veri dışarıdan okunamaz). Oyun raporu bugünkü gibi sadece izin veren
  oyuncuların olaylarından gelir; sunucu ayrıca oyun özeti yazmaz.

### Kötüye kullanıma karşı

- Worker'da IP başına basit hız sınırları (Cloudflare rate limiting bağlamasıyla; yoksa bellek içi):
  `room`/`quick`/`join` dakikada ~10, `events` dakikada ~30, `feedback` dakikada ~3. Aşınca 429.
- Tüm gövdelerde boyut sınırı (16 KB); WebSocket mesajlarında 4 KB.
- Amaç: tek bir kötü niyetli kaynağın ücretsiz kotayı bitirip online modu (ör. App Store
  incelemesi sırasında) kapatmasını zorlaştırmak.

### Kurulum ve yayın

- Kurulumu ben yaparım: `npx wrangler login` (sahibi tarayıcıda onaylar), D1 oluşturma, şema,
  `wrangler deploy`. İlk deploy'dan çıkan workers.dev adresi `config.json`'a ve koddaki
  varsayılana yazılır, sonra web sürümü GitHub'a gönderilir.

### İstemci değişiklikleri

- `online.js` yeniden: HTTP (`room/join/quick`) + WebSocket bağlantısı; kopunca artan beklemeyle
  yeniden bağlanma; uygulama öne gelince hemen yeniden bağlanma; `rid` ile istek-yanıt eşleme.
  Dışa açık arayüz bugünküyle aynı kalır (`call`, `listen`, `leave`, `stop`, `poll`, `storedSession`,
  `session`, `live`, `active`) ki `game.js` minimum değişsin. Oturum biçimi `{id, token, side}`
  (`chan` kalkar). `presence` artık sunucudan gelir.
- `analytics.js`: Supabase REST yerine `/api/events` ve `/api/feedback`.
- Sunucu adresi: açılışta `config.json` okunur (web'de aynı origin; uygulamada
  `https://ardaemir35.github.io/sahkart/config.json`), son bilinen adres yerel olarak saklanır,
  hiçbiri yoksa koddaki varsayılan kullanılır.
- `index.html`'den supabase-js, `tools/build-www.mjs`'den vendor kopyalama, `sw.js`'den önbellek
  kaydı kalkar. Uygulamada serbest yazı kapalı (bu App Store işinde zaten planlı).
- `privacy.html`: "Supabase / Frankfurt" yerine Cloudflare; veri yeri D1 yerleşimine göre.

## Test

- `wrangler dev` ile yerel sunucu; Node ile otomatik test: iki sahte oyuncu tam bir maç oynar
  (gizli el sızmıyor mu, hamle doğrulama, pes, rövanş, sohbet kuralları), hızlı eşleşme
  (eşleşme, iptal, kopuk bekleyen), yeniden bağlanma, süre bitişi alarmı.
- Canlıda: tarayıcıda iki sekme (biri TR biri EN), iOS simülatörü ile web arasında bir maç.
- Bot, eğitim, bulmaca internetsiz çalışmaya devam ediyor mu.

## Sahibinin kararları

- Cloudflare, yaklaşım A.
- App Store sürümünde serbest yazı kapalı, sadece iPhone, ücretsiz ve reklamsız (önceki karar).

## Tasarımcının (Claude) verdiği kararlar — sahibi kontrol etmeli

- Uygulamadan birinin olduğu odalarda serbest yazı iki taraf için de kapalı.
- Oyun raporu sunucu özetinden değil, izinli istatistik olaylarından gelir (bugünkü gibi).
- IP başına hız sınırları ve boyut sınırları.
- Oda/maç kimlik biçimi değişmiyor.

## Kurucuya bırakılanlar

- Dosya içi kod yapısı, yeniden bağlanma süreleri, oda kodu çakışma deneme sayısı.
- workers.dev alt alan adı (hesap adına göre oluşur).
