#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import * as z from 'zod/v4';

import { createLexigraph } from './index.js';

const kb = await createLexigraph();
const server = new McpServer({ name: 'lexigraph', version: '0.1.0' });

server.registerTool('knowledge_search', {
  description: 'Search the local Lexigraph knowledge base. Returns text chunks with document and heading citations.',
  inputSchema: {
    query: z.string().describe('Search query'),
    limit: z.number().int().min(1).max(50).optional().describe('Maximum results, default 8'),
    graphDepth: z.number().int().min(0).max(3).optional().describe('Expand through knowledge graph neighbors, default 0'),
  },
}, async ({ query, limit, graphDepth }) => ({
  content: [{ type: 'text', text: JSON.stringify(kb.search(query, { limit, graphDepth }), null, 2) }],
}));

server.registerTool('knowledge_list_documents', {
  description: 'List documents in the knowledge base.',
  inputSchema: {},
}, async () => ({
  content: [{ type: 'text', text: JSON.stringify({ documents: kb.listDocuments() }, null, 2) }],
}));

server.registerTool('knowledge_ingest_file', {
  description: 'Ingest a local file or directory into the knowledge base. Requires access to the path on the server machine.',
  inputSchema: {
    path: z.string().describe('Local file path'),
    extract: z.boolean().optional().describe('Run LLM entity/relation extraction, default follows LEXIGRAPH_EXTRACT'),
  },
}, async ({ path, extract }) => {
  const result = await kb.ingestFile(path, { extract });
  return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
});

server.registerTool('knowledge_get_graph', {
  description: 'Get extracted graph nodes and relations.',
  inputSchema: {},
}, async () => ({
  content: [{ type: 'text', text: JSON.stringify(kb.getGraph(), null, 2) }],
}));

server.registerTool('knowledge_delete_document', {
  description: 'Delete a document and its chunks, mentions and graph records.',
  inputSchema: { documentId: z.string() },
}, async ({ documentId }) => {
  const ok = await kb.deleteDocument(documentId);
  return { content: [{ type: 'text', text: JSON.stringify({ ok }) }] };
});

await server.connect(new StdioServerTransport());
process.on('SIGINT', () => { kb.close(); process.exit(0); });
process.on('SIGTERM', () => { kb.close(); process.exit(0); });
