#!/usr/bin/env node
// Stands in for `claude -p` with stream-json on both sides. The events, their order, and tool
// calls made one at a time are as recorded from Claude Code 2.1.354.
import { appendFileSync, readFileSync, readdirSync } from 'node:fs';
import { createInterface } from 'node:readline';

const { log, script } = JSON.parse(readFileSync(new URL('./script.json', import.meta.url), 'utf8'));
const note = (kind, data) => appendFileSync(log, `${JSON.stringify({ kind, data })}\n`);
const out = (event) => process.stdout.write(`${JSON.stringify({ parent_tool_use_id: null, session_id: 's', ...event })}\n`);
const flag = (name) => process.argv[process.argv.indexOf(name) + 1];

note('start', { args: process.argv.slice(2), env: process.env, cwd: process.cwd(), cwdFiles: readdirSync('.'), system: readFileSync(flag('--system-prompt-file'), 'utf8'), pid: process.pid });
if (script.dieWith) {
  process.stderr.write(script.dieWith);
  process.exit(1);
}

const server = JSON.parse(readFileSync(flag('--mcp-config'), 'utf8')).mcpServers.forge;
note('server', server);
let id = 0;
async function rpc(method, params, notification = false) {
  const res = await fetch(server.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...server.headers },
    body: JSON.stringify({ jsonrpc: '2.0', method, ...(params ? { params } : {}), ...(notification ? {} : { id: ++id }) }),
  });
  return notification ? undefined : res.json();
}
await rpc('server/discover');
await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'claude-code', version: '2.1.354' } });
await rpc('notifications/initialized', undefined, true);
const { tools } = (await rpc('tools/list')).result;
note('tools', tools);

const usage = { input_tokens: 2, output_tokens: 10, cache_read_input_tokens: 100, cache_creation_input_tokens: 5 };
let used = 0;
async function turn(messages) {
  out({ type: 'system', subtype: 'init', tools: script.tools ?? tools.map((t) => `mcp__forge__${t.name}`), mcp_servers: script.servers ?? [{ name: 'forge', status: 'connected' }] });
  let text = '';
  for (const m of messages) {
    if (m.hang) return new Promise(() => setInterval(() => {}, 1000));
    if (m.exit !== undefined) {
      process.stderr.write(m.stderr ?? '');
      process.exit(m.exit);
    }
    if (m.fail) {
      out({ type: 'assistant', error: m.fail.error, message: { id: 'synthetic', model: '<synthetic>', content: [{ type: 'text', text: m.fail.result }] } });
      out({ type: 'result', subtype: 'success', is_error: true, api_error_status: m.fail.status ?? null, result: m.fail.result, terminal_reason: 'api_error' });
      process.exit(1);
    }
    const message = `msg_${++used}`;
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: message } } });
    if (m.text) {
      text = m.text;
      out({ type: 'assistant', message: { id: message, content: [{ type: 'text', text: m.text }] } });
    }
    const calls = (m.calls ?? []).map((c, i) => ({ type: 'tool_use', id: `toolu_${used}_${i}`, name: `mcp__forge__${c.name}`, input: c.args ?? {} }));
    for (const c of calls) out({ type: 'assistant', message: { id: message, content: [c] } });
    const stop = m.stop ?? (calls.length ? 'tool_use' : 'end_turn');
    out({ type: 'stream_event', event: { type: 'message_delta', delta: { stop_reason: stop }, usage } });
    out({ type: 'stream_event', event: { type: 'message_stop' } });
    for (const c of calls) {
      const answer = await rpc('tools/call', { name: c.name.replace('mcp__forge__', ''), arguments: c.input, _meta: { 'claudecode/toolUseId': c.id, progressToken: 1 } });
      note('answer', answer);
      out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: c.id, content: answer.result?.content }] } });
    }
    if (!calls.length && (m.stop ?? 'end_turn') !== 'continue') {
      out({ type: 'result', subtype: 'success', is_error: false, result: text, stop_reason: stop, total_cost_usd: 0.001, usage });
      return undefined;
    }
  }
  return undefined;
}

let n = 0;
for await (const line of createInterface({ input: process.stdin })) {
  note('said', JSON.parse(line));
  await turn(script.turns[n++] ?? [{ text: 'nothing scripted' }]);
}
