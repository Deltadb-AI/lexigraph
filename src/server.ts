import { createServer } from 'node:http';

import type { Lexigraph } from './index.js';

function sendJson(response: any, status: number, data: unknown): void {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  });
  response.end(JSON.stringify(data));
}

async function readJson(request: any): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export function startServer(kb: Lexigraph, port: number): Promise<unknown> {
  const server = createServer(async (request, response) => {
    if (request.method === 'OPTIONS') {
      sendJson(response, 204, null);
      return;
    }
    if (kb.config.apiKey) {
      const auth = String(request.headers.authorization || '');
      if (auth !== `Bearer ${kb.config.apiKey}`) {
        sendJson(response, 401, { error: 'Unauthorized' });
        return;
      }
    }

    try {
      const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);

      if (request.method === 'GET' && url.pathname === '/health') {
        sendJson(response, 200, { ok: true });
        return;
      }

      if (request.method === 'GET' && url.pathname === '/v1/documents') {
        sendJson(response, 200, { documents: kb.listDocuments() });
        return;
      }

      if (request.method === 'POST' && url.pathname === '/v1/documents') {
        const body = await readJson(request);
        const result = body.path
          ? await kb.ingestFile(String(body.path), { extract: body.extract })
          : await kb.ingestText(String(body.name || 'untitled.txt'), String(body.content || ''), { extract: body.extract });
        sendJson(response, 201, result);
        return;
      }

      if (request.method === 'POST' && url.pathname === '/v1/search') {
        const body = await readJson(request);
        sendJson(response, 200, kb.search(String(body.query || ''), {
          limit: Number(body.limit || 8),
          graphDepth: Number(body.graphDepth || 0),
        }));
        return;
      }

      const deleteMatch = /^\/v1\/documents\/([^/]+)$/.exec(url.pathname);
      if (request.method === 'DELETE' && deleteMatch) {
        const deleted = await kb.deleteDocument(decodeURIComponent(deleteMatch[1]));
        sendJson(response, deleted ? 200 : 404, { ok: deleted });
        return;
      }

      if (request.method === 'GET' && url.pathname === '/v1/graph') {
        sendJson(response, 200, kb.getGraph());
        return;
      }

      sendJson(response, 404, { error: 'Not found' });
    } catch (error) {
      sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) });
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () => {
      console.log(`Lexigraph API listening on http://127.0.0.1:${port}`);
      resolve(server);
    });
  });
}
