import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createLexigraph } from '../dist/index.js';
import { startServer } from '../dist/server.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = await mkdtemp(join(tmpdir(), 'lexigraph-'));
const dataDir = join(root, 'data');

try {
  const kb = await createLexigraph({ dataDir });
  const contract = await kb.ingestFile('examples/docs/contract.md');
  const product = await kb.ingestFile('examples/docs/product.md');
  assert.equal(contract.duplicate, false);
  assert.equal(product.chunks > 0, true);
  assert.equal((await kb.ingestFile('examples/docs/contract.md')).duplicate, true);

  const zh = kb.search('违约责任');
  assert.equal(zh.results[0]?.document, 'contract.md');
  assert.match(zh.results[0].text, /违约责任/);

  const en = kb.search('embedding');
  assert.equal(en.results[0]?.document, 'product.md');

  assert.equal(kb.listDocuments().length, 2);
  assert.equal(await kb.deleteDocument(contract.documentId), true);
  assert.equal(kb.listDocuments().length, 1);
  kb.close();

  const graphDir = join(root, 'graph-data');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    async json() {
      return {
        choices: [{
          message: {
            content: JSON.stringify({
              nodes: [
                { name: '违约责任', type: 'concept', description: '违反合同的责任' },
                { name: '合同', type: 'document', description: '软件服务合同' },
              ],
              edges: [{ source: '合同', target: '违约责任', label: '包含' }],
            }),
          },
        }],
      };
    },
  });
  const graphKb = await createLexigraph({
    dataDir: graphDir,
    extract: true,
    llm: { baseUrl: 'http://mock', apiKey: 'test', model: 'mock' },
  });
  const graphIngest = await graphKb.ingestText('graph.md', '# 合同\n\n合同包含违约责任。');
  assert.equal(graphIngest.entities >= 2, true);
  assert.equal(graphIngest.relations >= 1, true);
  const graph = graphKb.getGraph();
  assert.equal(graph.nodes.length >= 2, true);
  assert.equal(graph.edges.length >= 1, true);
  assert.equal(graphKb.search('违约责任', { graphDepth: 1 }).results.length >= 1, true);
  graphKb.close();
  globalThis.fetch = originalFetch;

  const serverDir = join(root, 'server-data');
  const api = await createLexigraph({ dataDir: serverDir });
  await api.ingestText('api.md', '# API\n\n保密义务适用于双方。');
  const server = await startServer(api, 0);
  const { port } = server.address();
  const health = await fetch(`http://127.0.0.1:${port}/health`).then((response) => response.json());
  assert.equal(health.ok, true);
  const response = await fetch(`http://127.0.0.1:${port}/v1/search`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: '保密义务' }),
  }).then((res) => res.json());
  assert.equal(response.results[0].document, 'api.md');
  await new Promise((resolve) => server.close(resolve));
  api.close();

  const mcpDir = join(root, 'mcp-data');
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['dist/mcp.js'],
    env: { ...process.env, LEXIGRAPH_DATA_DIR: mcpDir },
  });
  const client = new Client({ name: 'lexigraph-smoke', version: '0.1.0' });
  await client.connect(transport);
  const tools = await client.listTools();
  assert.equal(tools.tools.some((tool) => tool.name === 'knowledge_search'), true);
  await client.callTool({ name: 'knowledge_ingest_file', arguments: { path: 'examples/docs/contract.md', extract: false } });
  const mcpSearch = await client.callTool({ name: 'knowledge_search', arguments: { query: '违约责任' } });
  assert.match(mcpSearch.content[0].text, /contract.md/);
  await client.close();

  console.log('smoke test passed');
} finally {
  await rm(root, { recursive: true, force: true });
}
