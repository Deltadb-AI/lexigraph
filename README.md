<p align="center">
  <img src="assets/cover.png" alt="Lexigraph" width="420">
</p>

<p align="center">
  <a href="https://github.com/Deltadb-AI/lexigraph/actions/workflows/ci.yml"><img src="https://github.com/Deltadb-AI/lexigraph/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://www.npmjs.com/package/lexigraph"><img src="https://img.shields.io/npm/v/lexigraph.svg" alt="npm"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT"></a>
</p>

# Lexigraph

Lightweight, local-first, embedding-free document search and knowledge graph.

Lexigraph is a small Node.js engine for teams that want precise, auditable document retrieval without running a vector database. It combines:

- SQLite FTS5 + BM25 for lexical search
- CJK unigram/bigram indexing (no external tokenizer)
- Optional knowledge graph extraction through an OpenAI-compatible LLM
- Optional graph expansion during search
- Local or S3-compatible object storage

## Why lightweight

- One SQLite file for documents, chunks, FTS index and graph
- No embedding model, vector database or tokenizer service
- No external service required for lexical search
- LLM is optional and only used for graph extraction or query expansion
- Small Node.js codebase with CLI, HTTP API, SDK and MCP sharing one core

"Fast" here means no embedding inference and no network round-trip for search. It is not a claim about a specific benchmark; add real benchmarks before making performance comparisons.

## Requirements

- Node.js 24+ (uses built-in `node:sqlite` with FTS5)
- npm 10+ or pnpm 10+

## Install

```bash
npm install -g lexigraph
lexigraph init
lexigraph add ./docs
lexigraph search "违约责任"
```

Or run without installing:

```bash
npx -y lexigraph init
npx -y lexigraph add ./docs
npx -y lexigraph search "违约责任"
```

## Local development

```bash
pnpm install
cp .env.example .env
pnpm build
node dist/cli.js init
node dist/cli.js add examples/docs
node dist/cli.js search "违约责任" --graph-depth 1
```

Run the HTTP API:

```bash
lexigraph serve --port 8787
curl http://127.0.0.1:8787/v1/search \
  -H 'content-type: application/json' \
  -d '{"query":"S3 object storage","limit":5}'
```

## Configuration

Copy `.env.example` to `.env`.

- `LEXIGRAPH_DATA_DIR`: database and local objects directory
- `LEXIGRAPH_LLM_*`: optional OpenAI-compatible LLM for graph extraction
- `LEXIGRAPH_EXTRACT=false`: disable graph extraction
- `LEXIGRAPH_STORAGE_DRIVER=local|s3`: local storage by default
- `LEXIGRAPH_S3_*`: S3-compatible storage settings
- `LEXIGRAPH_API_KEY`: optional bearer token for HTTP API

Without an LLM key, Lexigraph still works as a full-text document search engine.

## SDK

```bash
npm install lexigraph
```

```ts
import { createLexigraph } from "lexigraph";

const kb = await createLexigraph();
await kb.ingestFile("contract.pdf", { extract: true });
const result = kb.search("违约责任", { limit: 5, graphDepth: 1 });

for (const hit of result.results) {
  console.log(hit.document, hit.heading, hit.score);
  console.log(hit.text);
}
kb.close();
```

## MCP server

For Claude, Cursor, or any MCP-compatible agent:

```json
{
  "mcpServers": {
    "lexigraph": {
      "command": "npx",
      "args": ["-y", "--package", "lexigraph", "lexigraph-mcp"],
      "env": {
        "LEXIGRAPH_DATA_DIR": "/absolute/path/to/lexigraph-data"
      }
    }
  }
}
```

Tools: `knowledge_search`, `knowledge_list_documents`, `knowledge_ingest_file`, `knowledge_get_graph`, `knowledge_delete_document`.

## HTTP API

- `GET /health`
- `GET /v1/documents`
- `POST /v1/documents` `{ "path": "/path/to/file" }` or `{ "name": "note.md", "content": "..." }`
- `POST /v1/search` `{ "query": "违约责任", "limit": 8, "graphDepth": 1 }`
- `DELETE /v1/documents/:id`
- `GET /v1/graph`

## Search model

Lexigraph does not use embeddings by default. It indexes Latin words and Chinese character unigrams/bigrams into FTS5, then ranks with BM25. With an LLM configured, extracted entities can expand results through graph neighbors.

This is intentionally optimized for exact terms, product names, contract clauses, IDs, and citations. Embeddings can be added later as an optional adapter, but are not required.

## Supported files

Markdown, text, CSV, JSON, HTML, YAML, source code, PDF, DOCX.

## Status

Early MVP. APIs may change before 1.0.

## License

MIT
