import http from 'node:http';
import type { AddressInfo } from 'node:net';

type Json = Record<string, unknown>;
export interface McpFake {
  /** `modern` is 2026-07-28, `legacy` 2025-11-25 with sessions. */
  era?: 'modern' | 'legacy';
  tools?: Json[];
  /** Tools per page. */
  page?: number;
  /** Answer as an event stream, after a comment and a notification. */
  stream?: boolean;
  token?: string;
  call?(name: string, args: Json, at: number): Json | Promise<Json>;
  /** Answer a call with a JSON-RPC error, or end the stream without an answer. */
  broken?: 'error' | 'silent';
  /** Legacy: end the session after this many calls. */
  sessionCalls?: number;
  raw?(req: http.IncomingMessage, res: http.ServerResponse): boolean;
}

/** An MCP server that refuses what the specification tells servers to refuse. */
export async function mcpServer(o: McpFake = {}) {
  const seen: Array<{ method: string; http: string; headers: http.IncomingHttpHeaders; body: Json }> = [];
  const era = o.era ?? 'modern';
  let session: string | undefined;
  let sessions = 0;
  let calls = 0;
  let inSession = 0;
  const decode = (v: string | undefined) => (v?.startsWith('=?base64?') ? Buffer.from(v.slice(9, -2), 'base64').toString('utf8') : v);
  const text = (t: string): Json => ({ resultType: 'complete', content: [{ type: 'text', text: t }] });

  const server = http.createServer(async (req, res) => {
    if (o.raw?.(req, res)) return;
    let sent = '';
    for await (const chunk of req) sent += String(chunk);
    const body = (sent ? JSON.parse(sent) : {}) as Json & { method?: string; params?: Json & { name?: string; arguments?: Json; cursor?: string; _meta?: Json } };
    const method = body.method ?? '';
    seen.push({ method, http: req.method ?? '', headers: req.headers, body });
    const send = (code: number, value?: Json, headers: Record<string, string> = {}) => {
      res.writeHead(code, { 'content-type': 'application/json', ...headers });
      res.end(value ? JSON.stringify(value) : undefined);
    };
    const fail = (code: number, error: Json) => send(code, { jsonrpc: '2.0', id: body.id ?? null, error });
    const answer = (result: Json, headers: Record<string, string> = {}) => {
      const message = JSON.stringify({ jsonrpc: '2.0', id: body.id, result });
      if (!o.stream) return send(200, JSON.parse(message) as Json, headers);
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', ...headers });
      res.write(': hello\r\n\r\nid: 1\r\ndata:\r\n\r\n');
      res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress' })}\n\n`);
      // Split in the middle, and never closed: the client has to stop at the answer.
      res.write(`data: ${message.slice(0, 20)}`);
      setTimeout(() => res.write(`${message.slice(20)}\n\n`), 5);
    };

    if (o.token && req.headers.authorization !== `Bearer ${o.token}`) return send(401);
    if (!req.headers.accept?.includes('application/json') || !req.headers.accept.includes('text/event-stream')) {
      if (req.method === 'POST') return send(406);
    }
    if (era === 'legacy') {
      if (req.method === 'DELETE') {
        session = undefined;
        return send(204);
      }
      if (method === 'initialize') {
        session = `s${++sessions}`;
        inSession = 0;
        return answer({ protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'f', version: '1' } }, { 'mcp-session-id': session });
      }
      if (!req.headers['mcp-session-id']) return send(400, { error: 'no session' });
      if (req.headers['mcp-session-id'] !== session) return send(404);
      if (req.headers['mcp-protocol-version'] !== '2025-11-25') return send(400);
      if (method.startsWith('notifications/')) return send(202);
    } else {
      const meta = body.params?._meta ?? {};
      const version = meta['io.modelcontextprotocol/protocolVersion'];
      if (version !== '2026-07-28') return fail(400, { code: -32022, message: 'Unsupported protocol version', data: { supported: ['2026-07-28'] } });
      const wrong =
        req.headers['mcp-protocol-version'] !== version ||
        req.headers['mcp-method'] !== method ||
        !meta['io.modelcontextprotocol/clientCapabilities'] ||
        (method === 'tools/call' && decode(req.headers['mcp-name'] as string | undefined) !== body.params?.name);
      if (wrong) return fail(400, { code: -32020, message: 'Header mismatch' });
    }
    const tools = o.tools ?? [{ name: 'get_issue', description: 'Reads an issue', inputSchema: { type: 'object', properties: { id: { type: 'string' } } } }];
    if (method === 'tools/list') {
      const from = Number(body.params?.cursor ?? 0);
      const to = from + (o.page ?? tools.length);
      return answer({ resultType: 'complete', tools: tools.slice(from, to), ...(to < tools.length ? { nextCursor: String(to) } : {}) });
    }
    if (method === 'tools/call') {
      if (o.broken === 'error') return fail(200, { code: -32602, message: 'Unknown issue' });
      if (o.broken === 'silent') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        return res.end(': bye\n\n');
      }
      if (o.sessionCalls !== undefined && inSession++ >= o.sessionCalls) {
        session = undefined;
        return send(404);
      }
      return answer(await (o.call?.(String(body.params?.name), body.params?.arguments ?? {}, calls++) ?? text('ok')));
    }
    return fail(404, { code: -32601, message: 'Method not found' });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
    seen,
    text,
    methods: () => seen.map((s) => s.method || s.http),
    close: () => new Promise<void>((done) => { server.closeAllConnections(); server.close(() => done()); }),
  };
}
