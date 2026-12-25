import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { startToolServer, type ToolServer } from '../../../src/providers/claudeCode/toolServer.js';

let server: ToolServer;
beforeEach(async () => {
  server = await startToolServer([
    { name: 'read_file', description: 'reads', parameters: { type: 'object', properties: {} } },
    { name: `mcp__tracker__${'very_long_'.repeat(8)}name`, description: 'long', parameters: { type: 'object' }, foreign: true },
  ]);
});
afterEach(() => server.close());

const post = (body: unknown, headers: Record<string, string> = server.headers) =>
  fetch(server.url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const rpc = async (method: string, params?: unknown) => (await post({ jsonrpc: '2.0', id: 7, method, params })).json();
const call = (id: string | undefined) => rpc('tools/call', { name: 'read_file', arguments: {}, ...(id ? { _meta: { 'claudecode/toolUseId': id } } : {}) });

describe('the tool server', () => {
  it('listens on this machine only', () => expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\//));

  it.each([[{}], [{ authorization: 'Bearer wrong' }], [{ authorization: 'Bearer ' }]])('turns away a caller without the secret', async (headers) => {
    expect((await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, headers)).status).toBe(401);
  });

  it('greets, and answers a ping', async () => {
    expect((await rpc('initialize', { protocolVersion: '2025-11-25' })).result).toMatchObject({ protocolVersion: '2025-11-25', capabilities: { tools: {} } });
    expect((await rpc('ping')).result).toEqual({});
  });

  it('lists the tools, each allowed a long result, under names that fit', async () => {
    const { tools } = (await rpc('tools/list')).result;
    expect(tools[0]).toMatchObject({ name: 'read_file', description: 'reads', inputSchema: { type: 'object', properties: {} }, _meta: { 'anthropic/maxResultSizeChars': 500_000 } });
    expect(tools[1].name.length).toBeLessThanOrEqual(50);
    expect(server.ownName(tools[1].name)).toMatch(/^mcp__tracker__very_long_/);
  });

  it('gives a call the answer meant for it, whichever comes first', async () => {
    const early = call('a');
    server.answer('b', { content: [{ type: 'text', text: 'B' }] });
    server.answer('a', { content: [{ type: 'text', text: 'A' }] });
    expect((await early).result.content[0].text).toBe('A');
    expect((await call('b')).result.content[0].text).toBe('B');
  });

  it('refuses a call that does not say which it is, and never runs anything itself', async () => {
    expect((await call(undefined)).error.message).toMatch(/update Claude Code/i);
  });

  it('knows nothing else', async () => {
    expect((await rpc('resources/list')).error.code).toBe(-32601);
    expect((await fetch(server.url, { headers: server.headers })).status).toBe(405);
    expect((await post('not json')).status).toBe(400);
    expect((await post({ jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
  });

  it('refuses a body too large to be a call', async () => {
    expect((await post(JSON.stringify({ x: 'y'.repeat(11_000_000) })).catch(() => ({ status: 413 }))).status).toBe(413);
  });
});
