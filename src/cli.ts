#!/usr/bin/env node
import { readdir, stat } from 'node:fs/promises';
import { existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { createLexigraph, type IngestResult } from './index.js';
import { startServer } from './server.js';
import { SUPPORTED_EXTENSIONS } from './extract.js';

function usage(): void {
  console.log(`lexigraph 0.1.0

Usage:
  lexigraph init
  lexigraph add <file|directory> [--no-extract]
  lexigraph search <query> [--limit 8] [--graph-depth 0] [--json]
  lexigraph list [--json]
  lexigraph delete <documentId>
  lexigraph graph [--json]
  lexigraph serve [--port 8787]

Environment: copy .env.example to .env and edit it.
`);
}

function flag(args: string[], name: string): boolean {
  return args.includes(name);
}

function value(args: string[], name: string, fallback?: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
}

async function collectFiles(target: string): Promise<string[]> {
  const info = await stat(target).catch(() => null);
  if (!info) throw new Error(`Path not found: ${target}`);
  if (info.isFile()) return [target];
  if (!info.isDirectory()) return [];
  const out: string[] = [];
  for (const entry of await readdir(target, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'data') continue;
    const child = join(target, entry.name);
    if (entry.isDirectory()) out.push(...await collectFiles(child));
    else if (SUPPORTED_EXTENSIONS.has((entry.name.match(/\.[^.]+$/)?.[0] || '').toLowerCase())) out.push(child);
  }
  return out;
}

function printIngest(result: IngestResult): void {
  if (result.duplicate) {
    console.log(`skip  ${result.name}  (already imported: ${result.documentId})`);
    return;
  }
  const extra = result.entities || result.relations ? `, ${result.entities} entities, ${result.relations} relations` : '';
  console.log(`ok    ${result.name}  ${result.chunks} chunks${extra}`);
  for (const warning of result.warnings.slice(0, 3)) console.warn(`warn  ${warning}`);
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    usage();
    return;
  }

  if (command === 'init') {
    const kb = await createLexigraph();
    if (!existsSync('.env')) {
      writeFileSync('.env', `# Lexigraph configuration\nLEXIGRAPH_DATA_DIR=./data\nLEXIGRAPH_EXTRACT=true\nLEXIGRAPH_STORAGE_DRIVER=local\nLEXIGRAPH_PORT=8787\n\n# Optional OpenAI-compatible LLM for graph extraction\nLEXIGRAPH_LLM_BASE_URL=\nLEXIGRAPH_LLM_API_KEY=\nLEXIGRAPH_LLM_MODEL=\n\n# Optional S3-compatible object storage\nLEXIGRAPH_S3_ENDPOINT=\nLEXIGRAPH_S3_REGION=auto\nLEXIGRAPH_S3_BUCKET=\nLEXIGRAPH_S3_ACCESS_KEY_ID=\nLEXIGRAPH_S3_SECRET_ACCESS_KEY=\nLEXIGRAPH_S3_PREFIX=lexigraph\n`);
      console.log('Created .env');
    }
    console.log(`Initialized Lexigraph data directory: ${kb.config.dataDir}`);
    console.log(`Database: ${kb.config.dbPath}`);
    console.log('Edit .env to configure LLM / object storage.');
    kb.close();
    return;
  }

  if (command === 'serve') {
    const port = Number(value(args, '--port', process.env.LEXIGRAPH_PORT || '8787'));
    const kb = await createLexigraph({ port });
    await startServer(kb, port);
    return;
  }

  const kb = await createLexigraph();

  try {
    if (command === 'add') {
      const target = args.find((arg) => !arg.startsWith('--'));
      if (!target) throw new Error('add requires a file or directory path');
      const files = await collectFiles(resolve(target));
      if (!files.length) {
        console.log('No supported files found.');
        return;
      }
      let ok = 0;
      let skipped = 0;
      for (const file of files) {
        const showProgress = !flag(args, '--quiet');
        const result = await kb.ingestFile(file, {
          extract: !flag(args, '--no-extract'),
          onProgress: showProgress ? (message) => console.log(`  ${message}`) : undefined,
        });
        printIngest(result);
        if (result.duplicate) skipped += 1;
        else ok += 1;
      }
      console.log(`\nImported ${ok} file(s), skipped ${skipped}.`);
      return;
    }

    if (command === 'search') {
      const query = args.filter((arg) => !arg.startsWith('--') && !/^\d+$/.test(arg)).join(' ').trim();
      if (!query) throw new Error('search requires a query');
      const limit = Number(value(args, '--limit', '8'));
      const graphDepth = Number(value(args, '--graph-depth', '0'));
      const result = kb.search(query, { limit, graphDepth });
      if (flag(args, '--json')) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }
      console.log(`Search: ${result.query}  (${result.tookMs} ms)\n`);
      for (const [index, hit] of result.results.entries()) {
        const where = [hit.document, hit.heading].filter(Boolean).join(' / ');
        console.log(`${index + 1}. ${where}  [score ${hit.score.toFixed(2)}]`);
        console.log(`   ${hit.text.replace(/\s+/g, ' ').slice(0, 260)}`);
        if (hit.entities.length) console.log(`   entities: ${hit.entities.join(', ')}`);
        console.log();
      }
      if (!result.results.length) console.log('No results.');
      return;
    }

    if (command === 'list') {
      const docs = kb.listDocuments();
      if (flag(args, '--json')) {
        console.log(JSON.stringify(docs, null, 2));
        return;
      }
      if (!docs.length) {
        console.log('No documents yet.');
        return;
      }
      for (const doc of docs) {
        console.log(`${doc.id}  ${doc.chunks} chunks  ${doc.name}`);
      }
      return;
    }

    if (command === 'delete') {
      const id = args.find((arg) => !arg.startsWith('--'));
      if (!id) throw new Error('delete requires a document id');
      console.log(await kb.deleteDocument(id) ? `Deleted ${id}` : `Document not found: ${id}`);
      return;
    }

    if (command === 'graph') {
      const graph = kb.getGraph();
      if (flag(args, '--json')) {
        console.log(JSON.stringify(graph, null, 2));
        return;
      }
      console.log(`${graph.nodes.length} nodes, ${graph.edges.length} relations`);
      for (const node of graph.nodes.slice(0, 50)) console.log(`- ${node.name} (${node.type})`);
      return;
    }

    usage();
  } finally {
    kb.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
