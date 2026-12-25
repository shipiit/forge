import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { isRecord, type Json } from '../../mcp/http.js';
import type { ToolSpec } from '../types.js';

/**
 * How Claude Code reaches Forge's tools: a small MCP server on this machine.
 *
 * It runs nothing. A call waits here until the agent loop, which checks and
 * sandboxes every tool, hands over the answer for that exact call. So whoever
 * got hold of the address and the secret could wait, and no more.
 */

export type ToolAnswer = {
  content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>;
  isError?: boolean;
};

export interface ToolServer {
  url: string;
  headers: Record<string, string>;
  /** Names as Claude Code will show them. */
  names: string[];
  /** Forge's name for a tool, from the one it was listed under. */
  ownName(listed: string): string | undefined;
  answer(callId: string, result: ToolAnswer): void;
  close(): void;
}

/** A call's arguments can be a whole file; nothing larger than the loop would accept gets this far. */
const MAX_BODY = 10_000_000;

/** Past its own limit Claude Code writes a result to a file, which a session without file tools cannot open. */
const MAX_RESULT_CHARS = 500_000;

/** Claude Code puts `mcp__forge__` in front, and the API takes 64 characters. */
const MAX_NAME = 50;

interface Pending {
  promise: Promise<ToolAnswer>;
  resolve(answer: ToolAnswer): void;
}

function pending(): Pending {
  let resolve: Pending['resolve'] = () => {};
  const promise = new Promise<ToolAnswer>((r) => { resolve = r; });
  return { promise, resolve };
}

function listedNames(tools: ToolSpec[]): Map<string, ToolSpec> {
  const listed = new Map<string, ToolSpec>();
  tools.forEach((tool, i) => {
    const fits = /^[\w-]+$/.test(tool.name) && tool.name.length <= MAX_NAME;
    const suffix = `_${i}`;
    listed.set(fits ? tool.name : tool.name.replace(/[^\w-]/g, '_').slice(0, MAX_NAME - suffix.length) + suffix, tool);
  });
  return listed;
}

async function readBody(req: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parse(text: string): Json | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export async function startToolServer(tools: ToolSpec[]): Promise<ToolServer> {
  const secret = Buffer.from(`Bearer ${randomBytes(32).toString('hex')}`);
  const listed = listedNames(tools);
  const calls = new Map<string, Pending>();
  const callFor = (id: string): Pending => {
    const call = calls.get(id) ?? pending();
    calls.set(id, call);
    return call;
  };

  const handle = async (method: unknown, params: Json): Promise<{ result: unknown } | { error: { code: number; message: string } }> => {
    switch (method) {
      case 'initialize':
        return { result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'forge', version: '1' } } };
      case 'ping':
        return { result: {} };
      case 'tools/list':
        return {
          result: {
            tools: [...listed].map(([name, t]) => ({ name, description: t.description, inputSchema: t.parameters, _meta: { 'anthropic/maxResultSizeChars': MAX_RESULT_CHARS } })),
          },
        };
      case 'tools/call': {
        const id = isRecord(params._meta) ? params._meta['claudecode/toolUseId'] : undefined;
        if (typeof id !== 'string') return { error: { code: -32602, message: 'The call does not say which one it is. Please update Claude Code.' } };
        return { result: await callFor(id).promise };
      }
      default:
        return { error: { code: -32601, message: 'Not supported' } };
    }
  };

  const allowed = (req: IncomingMessage): boolean => {
    const given = Buffer.from(req.headers.authorization ?? '');
    return given.length === secret.length && timingSafeEqual(given, secret);
  };

  const serve = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!allowed(req)) return void res.writeHead(401).end();
    if (req.method !== 'POST') return void res.writeHead(405).end();
    const body = await readBody(req);
    if (body === undefined) return void res.writeHead(413, { connection: 'close' }).end();
    const message = parse(body);
    if (!message) return void res.writeHead(400).end();
    if (message.id === undefined) return void res.writeHead(202).end();
    const reply = await handle(message.method, isRecord(message.params) ? message.params : {});
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: message.id, ...reply }));
  };

  const server = createServer((req, res) => {
    serve(req, res).catch(() => res.destroy());
  });
  // A tool may take longer than the five minutes Node allows a request by default.
  server.requestTimeout = 0;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('The tool server for Claude Code has no port.');

  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    headers: { authorization: secret.toString() },
    names: [...listed.keys()],
    ownName: (name) => listed.get(name)?.name,
    answer: (id, result) => callFor(id).resolve(result),
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
