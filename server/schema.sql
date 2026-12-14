-- Şahkart / Chromate: anonim kullanım istatistikleri ve geri bildirim (Cloudflare D1)
-- Kurallar Worker'da da doğrulanır; burada son savunma olarak tekrar edilir.
CREATE TABLE IF NOT EXISTS events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  anon_id    TEXT NOT NULL CHECK (length(anon_id) BETWEEN 8 AND 40),
  session_id TEXT CHECK (session_id IS NULL OR length(session_id) <= 40),
  event      TEXT NOT NULL CHECK (length(event) BETWEEN 2 AND 40),
  props      TEXT NOT NULL DEFAULT '{}' CHECK (length(props) <= 2000),
  lang       TEXT CHECK (lang IS NULL OR length(lang) <= 5),
  platform   TEXT CHECK (platform IS NULL OR length(platform) <= 20),
  app_ver    TEXT CHECK (app_ver IS NULL OR length(app_ver) <= 20)
);
CREATE INDEX IF NOT EXISTS events_created ON events (created_at);
CREATE INDEX IF NOT EXISTS events_anon ON events (anon_id, created_at);
CREATE INDEX IF NOT EXISTS events_event ON events (event, created_at);

CREATE TABLE IF NOT EXISTS feedback (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  anon_id    TEXT CHECK (anon_id IS NULL OR length(anon_id) <= 40),
  message    TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 2000),
  contact    TEXT CHECK (contact IS NULL OR length(contact) <= 200),
  lang       TEXT CHECK (lang IS NULL OR length(lang) <= 5),
  context    TEXT NOT NULL DEFAULT '{}' CHECK (length(context) <= 2000)
);
CREATE INDEX IF NOT EXISTS feedback_created ON feedback (created_at);
