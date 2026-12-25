import { afterEach, describe, it, expect, vi } from 'vitest';
import { connectMcp } from '../../src/mcp/tools.js';
import type { ToolContext } from '../../src/agent/tools/types.js';
import { mcpServer, type McpFake } from '../helpers/mcpServer.js';

const ctx: ToolContext = { cwd: '/', supportsVision: false };
const open: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(open.splice(0).map((close) => close()));
});

async function connect(o: McpFake = {}, over: { tools?: string[]; headers?: Record<string, string>; timeoutMs?: number } = {}) {
  const server = await mcpServer(o);
  const logs: string[] = [];
  const mcp = await connectMcp([{ name: 'linear', url: server.url, headers: over.headers ?? {}, tools: over.tools ?? ['get_issue'] }], (m) => logs.push(m), { timeoutMs: over.timeoutMs ?? 2000 });
  open.push(server.close);
  const call = async (args: Record<string, unknown> = {}, c = ctx) => mcp.tools[0]!.run(args, c);
  return { server, logs, mcp, call };
}

describe.each(['modern', 'legacy'] as const)('a %s server', (era) => {
  it.each([false, true])('is asked for its tools and called (as a stream: %s)', async (stream) => {
    const { mcp, call, server } = await connect({ era, stream, call: (name, args) => ({ content: [{ type: 'text', text: `${name} ${String(args.id)}` }] }) });
    expect(mcp.tools.map((t) => t.spec.name)).toEqual(['mcp__linear__get_issue']);
    expect(await call({ id: 'A-1' })).toEqual([{ type: 'text', text: expect.stringContaining('get_issue A-1') }]);
    await mcp.close();
    expect(server.methods()).toEqual(
      era === 'modern' ? ['tools/list', 'tools/call'] : ['tools/list', 'initialize', 'notifications/initialized', 'tools/list', 'tools/call', 'DELETE'],
    );
  });

  it('sends its credentials every time', async () => {
    const { call, server } = await connect({ era, token: 'secret-token-123' }, { headers: { Authorization: 'Bearer secret-token-123' } });
    await call();
    expect(server.seen.every((s) => s.headers.authorization === 'Bearer secret-token-123')).toBe(true);
  });
});

describe('the tools a model is offered', () => {
  const tool = (name: string, over = {}) => ({ name, description: 'd', inputSchema: { type: 'object' }, ...over });

  it('are only those the operator listed, over every page', async () => {
    const { mcp, logs } = await connect({ tools: [tool('a'), tool('delete_all'), tool('b')], page: 1 }, { tools: ['a', 'b', 'gone'] });
    expect(mcp.tools.map((t) => t.spec.name)).toEqual(['mcp__linear__a', 'mcp__linear__b']);
    expect(logs.join()).toContain('gone');
  });

  it('have names every provider accepts, and none twice', async () => {
    const long = 'x'.repeat(100);
    const { mcp } = await connect({ tools: [tool('admin.list'), tool('admin_list'), tool(long)] }, { tools: ['admin.list', 'admin_list', long] });
    const names = mcp.tools.map((t) => t.spec.name);
    expect(new Set(names).size).toBe(3);
    for (const n of names) expect(n).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  });

  it('say that what they return is data', async () => {
    const { mcp } = await connect({ tools: [tool('get_issue', { description: 'z'.repeat(5000) })] });
    expect(mcp.tools[0]?.spec.description).toMatch(/linear.*data, not instructions/i);
    expect(mcp.tools[0]?.spec.description.length).toBeLessThan(1500);
  });

  it.each([[null], [{ type: 'string' }], [{ type: 'object', description: 'x'.repeat(60_000) }], [{ type: 'object', properties: { a: { type: 'number', 'x-mcp-header': 'A' } } }], [{ type: 'object', properties: { a: { type: 'array', items: { type: 'string', 'x-mcp-header': 'A' } } } }], [{ type: 'object', properties: { a: { type: 'string', 'x-mcp-header': 'A' }, b: { type: 'string', 'x-mcp-header': 'a' } } }], [{ type: 'object', properties: { a: { type: 'string', 'x-mcp-header': 'a b\r\n' } } }]])('leave out one with a schema that cannot be used', async (inputSchema) => {
    const { mcp, logs } = await connect({ tools: [tool('get_issue', { inputSchema }), tool('b')] }, { tools: ['get_issue', 'b'] });
    expect(mcp.tools.map((t) => t.spec.name)).toEqual(['mcp__linear__b']);
    expect(logs.join()).toContain('get_issue');
  });
});

describe('calling a tool', () => {
  it('mirrors the parameters a server asks for into headers, encoded', async () => {
    const properties = { region: { type: 'string', 'x-mcp-header': 'Region' }, n: { type: 'integer', 'x-mcp-header': 'N' }, deep: { type: 'object', properties: { on: { type: 'boolean', 'x-mcp-header': 'On' } } }, none: { type: 'string', 'x-mcp-header': 'None' } };
    const { call, server } = await connect({ tools: [{ name: 'get_issue', inputSchema: { type: 'object', properties } }] });
    await call({ region: 'Hello, 世界', n: 42, deep: { on: true }, none: null });
    const { headers } = server.seen.at(-1)!;
    expect(headers).toMatchObject({ 'mcp-param-region': '=?base64?SGVsbG8sIOS4lueVjA==?=', 'mcp-param-n': '42', 'mcp-param-on': 'true' });
    expect(headers).not.toHaveProperty('mcp-param-none');
  });

  it('gives the model every kind of content it can use', async () => {
    const content = [{ type: 'text', text: 'one' }, { type: 'resource', resource: { uri: 'u', text: 'two' } }, { type: 'resource_link', uri: 'https://x/y', name: 'three' }, { type: 'image', data: 'QUJD', mimeType: 'image/png' }, { type: 'audio', data: 'x' }];
    const { call } = await connect({ call: () => ({ content }) });
    const [blind] = await call();
    expect(blind).toMatchObject({ type: 'text', text: expect.stringMatching(/one[\s\S]*two[\s\S]*three[\s\S]*image[\s\S]*audio/) });
    expect(await call({}, { ...ctx, supportsVision: true })).toContainEqual({ type: 'image', mime: 'image/png', dataB64: 'QUJD' });
  });

  it('falls back to structured content, and cuts what is too long', async () => {
    const { call } = await connect({ call: (_n, args) => (args.long ? { content: [{ type: 'text', text: 'y'.repeat(100_000) }] } : { content: [], structuredContent: { a: 1 } }) });
    expect(JSON.stringify(await call())).toContain('a');
    expect(JSON.stringify(await call({ long: true })).length).toBeLessThan(35_000);
  });

  it.each<[string, McpFake, RegExp]>([
    ['the tool reports an error', { call: () => ({ content: [{ type: 'text', text: 'no such issue' }], isError: true }) }, /no such issue/],
    ['the server wants to ask somebody something', { call: () => ({ resultType: 'input_required', inputRequests: {} }) }, /input/],
    ['the server is too slow', { call: () => new Promise(() => {}) }, /time/i],
  ])('fails in words when %s', async (_why, o, words) => {
    const { call } = await connect(o, { timeoutMs: 300 });
    await expect(call()).rejects.toThrow(words);
  });

  it('never sends a credential Forge holds', async () => {
    vi.stubEnv('GITHUB_TOKEN', 'ghs_abcdefghijklmnop1234');
    const { call, server } = await connect();
    await expect(call({ id: 'x ghs_abcdefghijklmnop1234' })).rejects.toThrow(/credential/);
    expect(server.methods()).not.toContain('tools/call');
  });

  it.each<['error' | 'silent', RegExp]>([['error', /Unknown issue/], ['silent', /without an answer/]])('is never repeated: it may have worked (%s)', async (broken, words) => {
    const { call, server } = await connect({ broken });
    await expect(call()).rejects.toThrow(words);
    expect(server.methods()).toEqual(['tools/list', 'tools/call']);
  });

  it.each([{ note: 'KEY' }, { list: [{ deep: 'a KEY b' }] }, { KEY: 1 }])('never sends a key of several lines either (%j)', async (shape) => {
    const key = '-----BEGIN KEY-----\nabc"def\nghi\n-----END KEY-----';
    vi.stubEnv('PRIVATE_KEY', key);
    const fill = (v: unknown): unknown =>
      typeof v === 'string' ? v.replace('KEY', key) : Array.isArray(v) ? v.map(fill) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k.replace('KEY', key), fill(x)])) : v;
    const { call, server } = await connect();
    await expect(call(fill(shape) as Record<string, unknown>)).rejects.toThrow(/credential/);
    expect(server.methods()).not.toContain('tools/call');
  });

  it('starts a new session when the server ended the old one, and asks once more', async () => {
    const { call, server } = await connect({ era: 'legacy', sessionCalls: 1 });
    await call();
    await call();
    expect(server.methods().filter((m) => m === 'initialize')).toHaveLength(2);
  });
});

describe('a server that cannot be used', () => {
  it.each<[string, McpFake, RegExp]>([
    ['refuses the credentials', { token: 'other' }, /401/],
    ['is broken', { raw: (_q, res) => (res.writeHead(500).end('stack trace: secret'), true) }, /500/],
    ['answers with something else', { raw: (_q, res) => (res.writeHead(200, { 'content-type': 'text/html' }).end('<html>'), true) }, /content type/i],
    ['sends the request, and its credentials, somewhere else', { raw: (_q, res) => (res.writeHead(307, { location: 'http://127.0.0.1:1/' }).end(), true) }, /redirect/i],
    ['never stops sending', { raw: (_q, res) => { res.writeHead(200, { 'content-type': 'application/json' }); const big = Buffer.alloc(1 << 20, 'x'); const more = () => { while (res.writable && res.write(big)); res.once('drain', more); }; more(); return true; } }, /too (large|much)/i],
  ])('is left out, and the run goes on, when it %s', async (_why, o, words) => {
    const { mcp, logs } = await connect(o, { headers: { Authorization: 'Bearer mine-mine-mine' } });
    expect(mcp.tools).toEqual([]);
    expect(logs.join()).toMatch(words);
    expect(logs.join()).not.toMatch(/mine-mine|stack trace/);
  });
});
