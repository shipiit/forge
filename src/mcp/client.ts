import { encodeHeader } from './headers.js';
import { isRecord, post, type Json, type Reply } from './http.js';
import type { McpServer } from './servers.js';

/**
 * A client for tools on an MCP server, over Streamable HTTP.
 *
 * It speaks the current revision, where every request stands alone, and falls
 * back to the ones before it, which open a session first. Most servers in use
 * still are of that kind. Only listing and calling tools is implemented.
 */

const MODERN = '2026-07-28';
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26'];
/** Errors only a server of the current kind gives. */
const MODERN_ERRORS = new Set([-32020, -32021, -32022]);
const UNSUPPORTED_VERSION = -32022;
const MAX_PAGES = 20;
const CLIENT_INFO = { name: 'shipit-forge', version: '1' };

interface Session {
  version: string;
  id?: string;
}

export interface McpToolInfo {
  name: string;
  description: string;
  inputSchema: unknown;
}

const codeOf = (r: Reply): unknown => (isRecord(r.message?.error) ? r.message.error.code : undefined);

/** What went wrong, in words that are safe in a log: never the body of an answer that is not JSON-RPC. */
function failure(r: Reply): Error {
  const said = isRecord(r.message?.error) ? r.message.error.message : undefined;
  if (typeof said === 'string') return new Error(`it said: ${said.slice(0, 300)}`);
  return new Error(r.status >= 200 && r.status < 300 ? 'it ended without an answer' : `it answered with HTTP ${r.status}`);
}

export class McpClient {
  private nextId = 1;
  /** Set once the server turned out to need one. */
  private session: Session | undefined;
  /** Whether it is known which kind of server this is. */
  private settled = false;

  constructor(
    private readonly server: Pick<McpServer, 'url' | 'headers'>,
    private readonly timeoutMs: number,
  ) {}

  async listTools(): Promise<McpToolInfo[]> {
    const tools: McpToolInfo[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const result = await this.request('tools/list', cursor === undefined ? {} : { cursor });
      for (const t of Array.isArray(result.tools) ? result.tools : []) {
        if (isRecord(t) && typeof t.name === 'string') tools.push({ name: t.name, description: typeof t.description === 'string' ? t.description : '', inputSchema: t.inputSchema });
      }
      if (typeof result.nextCursor !== 'string') break;
      cursor = result.nextCursor;
    }
    return tools;
  }

  callTool(name: string, args: Json, headers: Record<string, string>): Promise<Json> {
    return this.request('tools/call', { name, arguments: args }, { 'Mcp-Name': encodeHeader(name), ...headers });
  }

  /** End a session, where there is one. Servers may refuse, and forget it by themselves. */
  async close(): Promise<void> {
    if (!this.session?.id) return;
    const headers = { ...this.server.headers, ...this.sessionHeaders(this.session) };
    this.session = undefined;
    await fetch(this.server.url, { method: 'DELETE', headers, redirect: 'manual', signal: AbortSignal.timeout(this.timeoutMs) })
      .then((res) => res.body?.cancel())
      .catch(() => undefined);
  }

  private async request(method: string, params: Json, headers: Record<string, string> = {}): Promise<Json> {
    let reply = this.session ? await this.sendInSession(this.session, method, params) : await this.sendModern(method, params, headers);
    // Only a first listing is ever sent twice. A tool call that failed may still have done its work.
    if (!this.settled && method === 'tools/list' && this.isLegacy(reply)) {
      this.session = await this.initialize();
      reply = await this.sendInSession(this.session, method, params);
    } else if (this.session?.id && reply.status === 404) {
      // The server ended the session, and did not act on this request.
      this.session = await this.initialize();
      reply = await this.sendInSession(this.session, method, params);
    }
    const result = reply.message?.result;
    if (!isRecord(result)) throw failure(reply);
    this.settled = true;
    return result;
  }

  private sendModern(method: string, params: Json, headers: Record<string, string>): Promise<Reply> {
    const _meta = {
      'io.modelcontextprotocol/protocolVersion': MODERN,
      'io.modelcontextprotocol/clientInfo': CLIENT_INFO,
      'io.modelcontextprotocol/clientCapabilities': {},
    };
    return this.send({ method, params: { ...params, _meta } }, { 'MCP-Protocol-Version': MODERN, 'Mcp-Method': method, ...headers });
  }

  private sendInSession(session: Session, method: string, params: Json): Promise<Reply> {
    return this.send({ method, params }, this.sessionHeaders(session));
  }

  private send(message: Json, headers: Record<string, string>): Promise<Reply> {
    return post(this.server.url, { jsonrpc: '2.0', id: this.nextId++, ...message }, { ...this.server.headers, ...headers }, this.timeoutMs);
  }

  private sessionHeaders(s: Session): Record<string, string> {
    return { 'MCP-Protocol-Version': s.version, ...(s.id ? { 'Mcp-Session-Id': s.id } : {}) };
  }

  /** Whether an answer to a modern request means the server predates it. */
  private isLegacy(r: Reply): boolean {
    if (r.status < 400 || r.status >= 500 || r.status === 401 || r.status === 403 || r.status === 429) return false;
    const code = codeOf(r);
    if (code === UNSUPPORTED_VERSION && isRecord(r.message?.error) && isRecord(r.message.error.data)) {
      const { supported } = r.message.error.data;
      return Array.isArray(supported) && supported.some((v) => LEGACY.includes(v));
    }
    return typeof code !== 'number' || !MODERN_ERRORS.has(code);
  }

  private async initialize(): Promise<Session> {
    const reply = await this.send({ method: 'initialize', params: { protocolVersion: LEGACY[0], capabilities: {}, clientInfo: CLIENT_INFO } }, {});
    const result = reply.message?.result;
    if (!isRecord(result)) throw failure(reply);
    const version = result.protocolVersion;
    if (typeof version !== 'string' || !LEGACY.includes(version)) throw new Error('it speaks a version of the protocol Forge does not');
    const session: Session = { version, ...(reply.session ? { id: reply.session } : {}) };
    await post(this.server.url, { jsonrpc: '2.0', method: 'notifications/initialized' }, { ...this.server.headers, ...this.sessionHeaders(session) }, this.timeoutMs);
    return session;
  }
}
