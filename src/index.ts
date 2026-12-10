import { createHash, randomUUID } from 'node:crypto';
import { basename, extname } from 'node:path';
import { readFile } from 'node:fs/promises';

import { loadConfig, type LexigraphConfig } from './config.js';
import { openDatabase, deleteDocumentRows, type LexigraphDb } from './db.js';
import { createStorage, type StorageAdapter } from './storage.js';
import { chunkText, contentTypeFor, extractText } from './extract.js';
import { tokenText, ftsQuery, tokenize } from './tokenize.js';
import { extractGraph } from './llm.js';

export { loadConfig, type LexigraphConfig } from './config.js';
export { tokenize, tokenText, ftsQuery } from './tokenize.js';

export interface IngestResult {
  documentId: string;
  name: string;
  chunks: number;
  duplicate: boolean;
  entities: number;
  relations: number;
  warnings: string[];
}

export interface SearchHit {
  chunkId: number;
  documentId: string;
  document: string;
  sourcePath: string | null;
  heading: string;
  text: string;
  score: number;
  entities: string[];
}

export interface SearchResult {
  query: string;
  tookMs: number;
  results: SearchHit[];
}

export interface DocumentInfo {
  id: string;
  name: string;
  sourcePath: string | null;
  storageKey: string | null;
  contentType: string | null;
  chunks: number;
  createdAt: string;
}

export interface GraphResult {
  nodes: Array<{ id: number; name: string; type: string; description: string | null; documentId: string }>;
  edges: Array<{ id: number; source: number; target: number; label: string | null; documentId: string }>;
}

export interface IngestOptions {
  extract?: boolean;
  onProgress?: (message: string) => void;
}

export class Lexigraph {
  readonly config: LexigraphConfig;
  private readonly db: LexigraphDb;
  private readonly storage: StorageAdapter;

  private constructor(config: LexigraphConfig, db: LexigraphDb, storage: StorageAdapter) {
    this.config = config;
    this.db = db;
    this.storage = storage;
  }

  static async create(options: Partial<LexigraphConfig> = {}): Promise<Lexigraph> {
    const config = loadConfig(options);
    const db = openDatabase(config.dbPath);
    const storage = createStorage(config);
    return new Lexigraph(config, db, storage);
  }

  async ingestFile(filePath: string, options: IngestOptions = {}): Promise<IngestResult> {
    const buffer = await readFile(filePath);
    const name = basename(filePath);
    return this.ingestBuffer(name, buffer, filePath, contentTypeFor(filePath), options);
  }

  async ingestText(name: string, text: string, options: IngestOptions = {}): Promise<IngestResult> {
    return this.ingestBuffer(name, Buffer.from(text, 'utf8'), null, 'text/plain', options);
  }

  private async ingestBuffer(
    name: string,
    buffer: Buffer,
    sourcePath: string | null,
    contentType: string,
    options: IngestOptions,
  ): Promise<IngestResult> {
    const hash = createHash('sha256').update(buffer).digest('hex');
    const existing = this.db.prepare('SELECT id, name FROM documents WHERE hash = ?').get(hash) as { id: string; name: string } | undefined;
    if (existing) {
      return {
        documentId: existing.id,
        name: existing.name,
        chunks: 0,
        duplicate: true,
        entities: 0,
        relations: 0,
        warnings: [],
      };
    }

    const text = sourcePath
      ? await extractText(sourcePath)
      : buffer.toString('utf8');
    if (!text.trim()) throw new Error(`No extractable text in ${name}`);

    const chunks = chunkText(text, tokenText);
    if (!chunks.length) throw new Error(`No chunks produced for ${name}`);

    const documentId = randomUUID();
    const storageKey = `documents/${hash}${extname(name).toLowerCase()}`;
    await this.storage.put(storageKey, buffer, contentType);

    const warnings: string[] = [];
    const insertDocument = this.db.prepare('INSERT INTO documents (id, name, source_path, storage_key, content_type, hash) VALUES (?, ?, ?, ?, ?, ?)');
    const insertChunk = this.db.prepare('INSERT INTO chunks (document_id, ord, heading, text, tokens) VALUES (?, ?, ?, ?, ?)');
    let entityCount = 0;
    let relationCount = 0;

    this.db.exec('BEGIN');
    try {
      insertDocument.run(documentId, name, sourcePath, storageKey, contentType, hash);
      const chunkIds: number[] = [];
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        const result = insertChunk.run(documentId, i, chunk.heading || null, chunk.text, chunk.tokens);
        const chunkId = Number(result.lastInsertRowid);
        chunkIds.push(chunkId);
      }

      const shouldExtract = options.extract ?? this.config.extract;
      if (shouldExtract && this.config.llm) {
        const insertEntity = this.db.prepare(`
          INSERT INTO entities (document_id, name, type, description) VALUES (?, ?, ?, ?)
          ON CONFLICT(document_id, name) DO UPDATE SET
            type = excluded.type,
            description = COALESCE(excluded.description, entities.description)
          RETURNING id
        `);
        const insertMention = this.db.prepare('INSERT OR IGNORE INTO mentions (chunk_id, entity_id) VALUES (?, ?)');
        const entityIds = new Map<string, number>();
        const pendingEdges: Array<{ source: string; target: string; label?: string }> = [];

        for (let i = 0; i < chunks.length; i++) {
          options.onProgress?.(`extract ${i + 1}/${chunks.length}`);
          try {
            const graph = await extractGraph(chunks[i].text, name, this.config.llm);
            for (const node of graph.nodes) {
              const row = insertEntity.get(documentId, node.name, node.type, node.description || null) as { id: number } | undefined;
              if (!row?.id) continue;
              entityIds.set(node.name, Number(row.id));
              insertMention.run(chunkIds[i], row.id);
              entityCount += 1;
            }
            pendingEdges.push(...graph.edges);
          } catch (error) {
            warnings.push(`chunk ${i + 1}: ${error instanceof Error ? error.message : String(error)}`);
          }
        }

        const insertRelation = this.db.prepare('INSERT OR IGNORE INTO relations (document_id, source_id, target_id, label) VALUES (?, ?, ?, ?)');
        for (const edge of pendingEdges) {
          const source = entityIds.get(edge.source);
          const target = entityIds.get(edge.target);
          if (!source || !target) continue;
          const result = insertRelation.run(documentId, source, target, edge.label || null);
          if (Number(result.changes) > 0) relationCount += 1;
        }
      }

      this.db.exec('COMMIT');
      return {
        documentId,
        name,
        chunks: chunks.length,
        duplicate: false,
        entities: entityCount,
        relations: relationCount,
        warnings,
      };
    } catch (error) {
      this.db.exec('ROLLBACK');
      await this.storage.remove(storageKey).catch(() => undefined);
      throw error;
    }
  }

  search(query: string, options: { limit?: number; graphDepth?: number } = {}): SearchResult {
    const started = Date.now();
    const match = ftsQuery(query);
    if (!match) return { query, tookMs: Date.now() - started, results: [] };
    const limit = Math.min(Math.max(options.limit ?? 8, 1), 50);
    const graphDepth = Math.min(Math.max(options.graphDepth ?? 0, 0), 3);
    const rows = this.db.prepare(`
      SELECT c.id AS chunkId, c.document_id AS documentId, c.heading, c.text,
             d.name AS document, d.source_path AS sourcePath, bm25(chunks_fts) AS rank
      FROM chunks_fts
      JOIN chunks c ON c.id = chunks_fts.rowid
      JOIN documents d ON d.id = c.document_id
      WHERE chunks_fts MATCH ?
      ORDER BY rank
      LIMIT ?
    `).all(match, limit * 3) as Array<{
      chunkId: number; documentId: string; heading: string | null; text: string;
      document: string; sourcePath: string | null; rank: number;
    }>;

    const hits = new Map<number, SearchHit>();
    for (const row of rows) {
      hits.set(row.chunkId, {
        chunkId: row.chunkId,
        documentId: row.documentId,
        document: row.document,
        sourcePath: row.sourcePath,
        heading: row.heading || '',
        text: row.text,
        score: Math.max(0.1, -row.rank),
        entities: [],
      });
    }

    if (graphDepth > 0) {
      const queryTokens = new Set(tokenize(query));
      const names = this.db.prepare('SELECT id, name FROM entities').all() as Array<{ id: number; name: string }>;
      const seeds = names.filter((row) => {
        const entityTokens = tokenize(row.name);
        return entityTokens.some((token) => queryTokens.has(token));
      });
      const visited = new Set<number>(seeds.map((row) => row.id));
      let frontier = seeds.map((row) => row.id);
      for (let depth = 0; depth < graphDepth; depth++) {
        if (!frontier.length) break;
        const placeholders = frontier.map(() => '?').join(',');
        const edges = this.db.prepare(`SELECT source_id AS source, target_id AS target FROM relations WHERE source_id IN (${placeholders}) OR target_id IN (${placeholders})`).all(...frontier, ...frontier) as Array<{ source: number; target: number }>;
        const next: number[] = [];
        for (const edge of edges) {
          for (const id of [edge.source, edge.target]) {
            if (!visited.has(id)) {
              visited.add(id);
              next.push(id);
            }
          }
        }
        frontier = next;
      }
      if (visited.size) {
        const entityIds = [...visited];
        const placeholders = entityIds.map(() => '?').join(',');
        const extra = this.db.prepare(`
          SELECT DISTINCT c.id AS chunkId, c.document_id AS documentId, c.heading, c.text,
                 d.name AS document, d.source_path AS sourcePath
          FROM mentions m
          JOIN chunks c ON c.id = m.chunk_id
          JOIN documents d ON d.id = c.document_id
          WHERE m.entity_id IN (${placeholders})
          LIMIT ?
        `).all(...entityIds, limit * 3) as Array<{
          chunkId: number; documentId: string; heading: string | null; text: string;
          document: string; sourcePath: string | null;
        }>;
        for (const row of extra) {
          if (!hits.has(row.chunkId)) {
            hits.set(row.chunkId, {
              chunkId: row.chunkId,
              documentId: row.documentId,
              document: row.document,
              sourcePath: row.sourcePath,
              heading: row.heading || '',
              text: row.text,
              score: 0.5,
              entities: [],
            });
          }
        }
      }
    }

    const results = [...hits.values()].sort((a, b) => b.score - a.score).slice(0, limit);
    for (const hit of results) {
      hit.entities = (this.db.prepare(`
        SELECT e.name FROM entities e JOIN mentions m ON m.entity_id = e.id WHERE m.chunk_id = ?
      `).all(hit.chunkId) as Array<{ name: string }>).map((row) => row.name);
    }
    return { query, tookMs: Date.now() - started, results };
  }

  listDocuments(): DocumentInfo[] {
    return this.db.prepare(`
      SELECT d.id, d.name, d.source_path AS sourcePath, d.storage_key AS storageKey,
             d.content_type AS contentType, d.created_at AS createdAt, COUNT(c.id) AS chunks
      FROM documents d LEFT JOIN chunks c ON c.document_id = d.id
      GROUP BY d.id ORDER BY d.created_at DESC
    `).all() as unknown as DocumentInfo[];
  }

  async deleteDocument(documentId: string): Promise<boolean> {
    const row = this.db.prepare('SELECT storage_key AS storageKey FROM documents WHERE id = ?').get(documentId) as { storageKey: string | null } | undefined;
    if (!row) return false;
    deleteDocumentRows(this.db, documentId);
    if (row.storageKey) await this.storage.remove(row.storageKey).catch(() => undefined);
    return true;
  }

  getGraph(): GraphResult {
    const nodes = this.db.prepare(`
      SELECT id, name, type, description, document_id AS documentId FROM entities ORDER BY id
    `).all() as GraphResult['nodes'];
    const edges = this.db.prepare(`
      SELECT id, source_id AS source, target_id AS target, label, document_id AS documentId FROM relations ORDER BY id
    `).all() as GraphResult['edges'];
    return { nodes, edges };
  }

  close(): void {
    this.db.close();
  }
}

export async function createLexigraph(options: Partial<LexigraphConfig> = {}): Promise<Lexigraph> {
  return Lexigraph.create(options);
}
