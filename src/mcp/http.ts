/** One JSON-RPC message over HTTP, answered with JSON or with an event stream. */

/** An issue tracker's longest answer is far below this; a server that never stops is not. */
const MAX_BYTES = 5_000_000;

export type Json = Record<string, unknown>;
export const isRecord = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

export interface Reply {
  status: number;
  session?: string;
  /** The JSON-RPC message with the request's id, or an error without one. */
  message?: Json;
}

const answers = (m: unknown, id: unknown): m is Json => isRecord(m) && ('result' in m || 'error' in m) && (m.id === id || m.id === null || m.id === undefined);

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Decoded text as it arrives, up to the limit. */
async function* textOf(res: Response): AsyncGenerator<string> {
  if (!res.body) return;
  const decoder = new TextDecoder();
  let size = 0;
  // Leaving this loop, by return or by throwing, closes the connection.
  for await (const chunk of res.body) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) throw new Error('its answer is too large');
    yield decoder.decode(chunk, { stream: true });
  }
}

/** The answer in an event stream. Comments, notifications and requests from the server are passed over. */
async function fromStream(res: Response, id: unknown): Promise<Json | undefined> {
  let pending = '';
  let data: string[] = [];
  for await (const text of textOf(res)) {
    pending += text;
    // A CR at the end may be half of a CRLF, so it waits for what comes next.
    const lines = pending.split(/\r\n|\n|\r(?!$)/);
    pending = lines.pop() ?? '';
    for (const line of lines) {
      if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      if (line !== '') continue;
      const message = parse(data.join('\n'));
      data = [];
      if (answers(message, id)) return message;
    }
  }
  return undefined;
}

export async function post(url: string, body: Json, headers: Record<string, string>, timeoutMs: number): Promise<Reply> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify(body),
    // Following one would send the credentials wherever the server says.
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });
  const session = res.headers.get('mcp-session-id') ?? undefined;
  const reply: Reply = { status: res.status, ...(session ? { session } : {}) };
  if (res.status >= 300 && res.status < 400) {
    await res.body?.cancel();
    throw new Error('it answered with a redirect, which is not followed');
  }
  if (body.id === undefined) {
    await res.body?.cancel();
    return reply;
  }
  const type = (res.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
  if (type === 'text/event-stream') {
    const message = await fromStream(res, body.id);
    return { ...reply, ...(message ? { message } : {}) };
  }
  let text = '';
  for await (const part of textOf(res)) text += part;
  if (res.ok && type !== 'application/json') throw new Error(`it answered with the content type ${type || 'unknown'}`);
  const message = parse(text);
  return { ...reply, ...(answers(message, body.id) ? { message } : {}) };
}
