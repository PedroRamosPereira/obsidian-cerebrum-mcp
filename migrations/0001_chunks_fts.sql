-- Tabela de chunks para busca lexical FTS5 no Cloudflare D1 (busca híbrida com Vectorize + RRF).
-- Aplicar com: npx wrangler d1 migrations apply cerebrum-fts --remote

CREATE TABLE IF NOT EXISTS chunks (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  title TEXT NOT NULL,
  folder TEXT NOT NULL,
  project TEXT NOT NULL,
  tag TEXT NOT NULL,
  tags TEXT NOT NULL,              -- todas as tags, com vírgula nas pontas: ,a,b,
  updated_at INTEGER NOT NULL,     -- segundos Unix; 0 quando não há data
  text TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
  title,
  text,
  path,
  content='chunks',
  content_rowid='rowid',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS chunks_ai AFTER INSERT ON chunks BEGIN
  INSERT INTO chunks_fts(rowid, title, text, path) VALUES (new.rowid, new.title, new.text, new.path);
END;

CREATE TRIGGER IF NOT EXISTS chunks_ad AFTER DELETE ON chunks BEGIN
  INSERT INTO chunks_fts(chunks_fts, rowid, title, text, path) VALUES ('delete', old.rowid, old.title, old.text, old.path);
END;

CREATE TRIGGER IF NOT EXISTS chunks_au AFTER UPDATE ON chunks BEGIN
  INSERT INTO chunks_fts(chunks_fts, rowid, title, text, path) VALUES ('delete', old.rowid, old.title, old.text, old.path);
  INSERT INTO chunks_fts(rowid, title, text, path) VALUES (new.rowid, new.title, new.text, new.path);
END;
