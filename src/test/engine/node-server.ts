import { createServer, type Server } from 'node:http';
import { createDecisionEngineServer } from '../../engine/server.js';

/** Test helper: runs the fetch-style engine handler behind a real node:http server. */
export function createNodeTestServer(
  ...args: Parameters<typeof createDecisionEngineServer>
): Server {
  const handler = createDecisionEngineServer(...args);
  return createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    const response = await handler(
      new Request(`http://localhost${req.url ?? '/'}`, {
        method: req.method ?? 'GET',
        headers,
        ...(body.length && req.method !== 'GET' ? { body } : {}),
      }),
    );
    res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
    res.end(await response.text());
  });
}
