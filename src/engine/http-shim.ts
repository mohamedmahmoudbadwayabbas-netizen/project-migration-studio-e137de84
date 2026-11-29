/**
 * Minimal adapter so the original node:http-style handler runs inside a fetch-style
 * server route (Request in, Response out) on the Worker runtime.
 */
export interface IncomingHeaders {
  authorization?: string;
  [name: string]: string | undefined;
}

export interface IncomingMessage extends AsyncIterable<Buffer> {
  method: string;
  url: string;
  headers: IncomingHeaders;
}

export interface ServerResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
  writeHead(statusCode: number, headers?: Record<string, string | number>): void;
  end(body?: string): void;
}

export async function fromWebRequest(
  request: Request,
): Promise<{ req: IncomingMessage; res: ServerResponse }> {
  const url = new URL(request.url);
  const headers: IncomingHeaders = {};
  request.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });
  const raw =
    request.method === 'GET' || request.method === 'HEAD' ? '' : await request.text();
  const req: IncomingMessage = {
    method: request.method,
    url: url.pathname + url.search,
    headers,
    async *[Symbol.asyncIterator]() {
      if (raw) yield Buffer.from(raw, 'utf8');
    },
  };
  const res: ServerResponse = {
    statusCode: 200,
    headers: {},
    body: '',
    writeHead(statusCode, hdrs = {}) {
      this.statusCode = statusCode;
      for (const [k, v] of Object.entries(hdrs)) {
        if (k.toLowerCase() === 'content-length') continue;
        this.headers[k] = String(v);
      }
    },
    end(body = '') {
      this.body = body;
    },
  };
  return { req, res };
}

export function toWebResponse(res: ServerResponse): Response {
  return new Response(res.body, { status: res.statusCode, headers: res.headers });
}
