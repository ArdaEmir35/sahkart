-- Şahkart / Chromate raporları (D1). Çalıştırma:
--   cd server && npx wrangler d1 execute sahkart --remote --file reports.sql
-- Her sorgu ayrı bir sonuç tablosu döndürür; sıra: 1 günlük, 2 geri dönüş, 3 eğitim hunisi,
-- 4 oyun sonuçları, 5 yarıda bırakılanlar / eşleşme, 6 son geri bildirimler.

-- 1) Günlük özet
WITH first_seen AS (SELECT anon_id, min(substr(created_at, 1, 10)) AS d FROM events GROUP BY anon_id)
SELECT substr(e.created_at, 1, 10) AS day,
       count(DISTINCT e.anon_id) AS players,
       count(DISTINCT CASE WHEN f.d = substr(e.created_at, 1, 10) THEN e.anon_id END) AS new_players,
       count(DISTINCT e.session_id) AS sessions,
       sum(e.event = 'game_start') AS games_started,
       sum(e.event = 'game_end') AS games_finished,
       sum(e.event = 'game_start' AND json_extract(e.props, '$.mode') <> 'bot') AS online_games,
       sum(e.event = 'tutorial_start') AS tutorial_starts,
       sum(e.event = 'tutorial_done') AS tutorial_done,
       sum(e.event = 'puzzle_solved') AS puzzles_solved,
       sum(e.event = 'feedback_sent') AS feedback
FROM events e JOIN first_seen f USING (anon_id)
GROUP BY day ORDER BY day DESC;

-- 2) Geri dönüş oranı (ilk geldiği güne göre gruplar)
WITH first_seen AS (SELECT anon_id, min(date(created_at)) AS d0 FROM events GROUP BY anon_id),
days AS (SELECT DISTINCT e.anon_id, julianday(date(e.created_at)) - julianday(f.d0) AS n FROM events e JOIN first_seen f USING (anon_id))
SELECT f.d0 AS cohort_day, count(*) AS players,
       round(100.0 * sum(EXISTS (SELECT 1 FROM days x WHERE x.anon_id = f.anon_id AND x.n = 1)) / count(*), 1) AS d1_pct,
       round(100.0 * sum(EXISTS (SELECT 1 FROM days x WHERE x.anon_id = f.anon_id AND x.n BETWEEN 1 AND 7)) / count(*), 1) AS d1_7_pct,
       round(100.0 * sum(EXISTS (SELECT 1 FROM days x WHERE x.anon_id = f.anon_id AND x.n = 7)) / count(*), 1) AS d7_pct
FROM first_seen f GROUP BY f.d0 ORDER BY f.d0 DESC;

-- 3) Eğitim hunisi
SELECT 0 AS lesson, 'started' AS step, count(DISTINCT anon_id) AS players FROM events WHERE event = 'tutorial_start'
UNION ALL
SELECT CAST(json_extract(props, '$.lesson') AS INTEGER), 'lesson finished', count(DISTINCT anon_id) FROM events WHERE event = 'tutorial_lesson' GROUP BY 1
ORDER BY 1;

-- 4) Oyun sonuçları (izin veren oyuncuların game_end olaylarından)
SELECT json_extract(props, '$.mode') AS mode, coalesce(json_extract(props, '$.level'), '-') AS level,
       count(*) AS games,
       round(100.0 * sum(json_extract(props, '$.result') = 'win') / count(*), 1) AS win_pct,
       round(avg(json_extract(props, '$.secs'))) AS avg_secs,
       round(avg(json_extract(props, '$.moves')), 1) AS avg_moves,
       sum(json_extract(props, '$.reason') = 'king') AS by_king,
       sum(json_extract(props, '$.reason') = 'empty') AS by_empty_hand,
       sum(json_extract(props, '$.reason') = 'time') AS by_time,
       sum(json_extract(props, '$.reason') = 'resign') AS by_resign
FROM events WHERE event = 'game_end' GROUP BY 1, 2 ORDER BY games DESC;

-- 5) Yarıda bırakılanlar ve eşleşme bekleme süreleri
SELECT event, json_extract(props, '$.mode') AS mode, count(*) AS times,
       round(avg(coalesce(json_extract(props, '$.moves'), 0)), 1) AS avg_moves_before,
       round(avg(json_extract(props, '$.wait_s'))) AS avg_wait_s
FROM events WHERE event IN ('game_abandon', 'quick_cancel', 'room_cancel', 'matched', 'room_join_fail')
GROUP BY 1, 2 ORDER BY 1, 2;

-- 6) Son geri bildirimler
SELECT created_at, lang, message, contact, context FROM feedback ORDER BY created_at DESC LIMIT 200;
