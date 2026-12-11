import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type LexigraphDb = DatabaseSync;

export function openDatabase(dbPath: string): LexigraphDb {
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  try {
    db.exec(`
    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      source_path TEXT,
      storage_key TEXT,
      content_type TEXT,
      hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE UNIQUE INDEX IF NOT EXISTS documents_hash_idx ON documents(hash);

    CREATE TABLE IF NOT EXISTS chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      ord INTEGER NOT NULL,
      heading TEXT,
      text TEXT NOT NULL,
      tokens TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS chunks_document_idx ON chunks(document_id);

    CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(tokens, content='chunks', content_rowid='id');

    CREATE TRIGGER IF NOT EXISTS chunks_ai AFTER INSERT ON chunks BEGIN
      INSERT INTO chunks_fts(rowid, tokens) VALUES (new.id, new.tokens);
    END;
    CREATE TRIGGER IF NOT EXISTS chunks_ad AFTER DELETE ON chunks BEGIN
      INSERT INTO chunks_fts(chunks_fts, rowid, tokens) VALUES ('delete', old.id, old.tokens);
    END;
    CREATE TRIGGER IF NOT EXISTS chunks_au AFTER UPDATE ON chunks BEGIN
      INSERT INTO chunks_fts(chunks_fts, rowid, tokens) VALUES ('delete', old.id, old.tokens);
      INSERT INTO chunks_fts(rowid, tokens) VALUES (new.id, new.tokens);
    END;

    CREATE TABLE IF NOT EXISTS entities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'entity',
      description TEXT,
      UNIQUE(document_id, name)
    );
    CREATE INDEX IF NOT EXISTS entities_name_idx ON entities(name);

    CREATE TABLE IF NOT EXISTS relations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      source_id INTEGER NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
      target_id INTEGER NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
      label TEXT,
      UNIQUE(document_id, source_id, target_id, label)
    );

    CREATE TABLE IF NOT EXISTS mentions (
      chunk_id INTEGER NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
      entity_id INTEGER NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
      PRIMARY KEY(chunk_id, entity_id)
    );
    `);
  } catch (error) {
    db.close();
    if (String(error).includes('fts5')) {
      throw new Error('SQLite FTS5 is not available in this Node.js build. Use Node.js 24 or newer.');
    }
    throw error;
  }
  return db;
}

export function deleteDocumentRows(db: LexigraphDb, documentId: string): void {
  db.prepare('DELETE FROM documents WHERE id = ?').run(documentId);
}
