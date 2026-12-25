import { isRecord, type Json } from '../../mcp/http.js';
import { addUsage } from '../../util/cost.js';
import type { ChatResult, StopReason, ToolCall, Usage } from '../types.js';

const count = (v: unknown): number => (typeof v === 'number' ? v : 0);

function toUsage(u: Json): Usage {
  const read = count(u.cache_read_input_tokens);
  const write = count(u.cache_creation_input_tokens);
  return {
    inputTokens: count(u.input_tokens),
    outputTokens: count(u.output_tokens),
    ...(read ? { cacheReadTokens: read } : {}),
    ...(write ? { cacheWriteTokens: write } : {}),
  };
}

/** What Claude has said since it was last answered, put together from the program's events. */
export class Reply {
  readonly calls: ToolCall[] = [];
  /** Why the API refused, in Claude Code's own word for it. */
  error: string | undefined;
  stop: string | undefined;
  private text: string[] = [];
  private reasoning = '';
  private usage: Usage = { inputTokens: 0, outputTokens: 0 };
  private ended = false;

  /** Whether the message is complete and waits for tools. Later calls are only made once earlier ones are answered. */
  get wantsTools(): boolean {
    return this.ended && this.stop === 'tool_use' && this.calls.length > 0;
  }

  add(e: Json): void {
    if (e.type === 'assistant' && isRecord(e.message)) {
      if (typeof e.error === 'string') this.error = e.error;
      else if (Array.isArray(e.message.content)) e.message.content.filter(isRecord).forEach((b) => this.block(b));
      return;
    }
    const inner = e.type === 'stream_event' && isRecord(e.event) ? e.event : undefined;
    if (inner?.type === 'message_start') this.ended = false;
    if (inner?.type === 'message_stop') this.ended = true;
    if (inner?.type !== 'message_delta') return;
    if (isRecord(inner.usage)) this.usage = addUsage(this.usage, toUsage(inner.usage));
    if (isRecord(inner.delta) && typeof inner.delta.stop_reason === 'string') this.stop = inner.delta.stop_reason;
  }

  result(stopReason: StopReason, ownName: (listed: string) => string): ChatResult {
    return {
      text: this.text.join('\n\n'),
      toolCalls: this.calls.map((c) => ({ ...c, name: ownName(c.name) })),
      usage: this.usage,
      stopReason,
      ...(this.reasoning ? { reasoning: this.reasoning } : {}),
    };
  }

  private block(b: Json): void {
    if (b.type === 'text' && typeof b.text === 'string' && b.text) this.text.push(b.text);
    if (b.type === 'thinking' && typeof b.thinking === 'string') this.reasoning += b.thinking;
    if (b.type === 'tool_use' && typeof b.id === 'string' && typeof b.name === 'string') this.calls.push({ id: b.id, name: b.name, args: isRecord(b.input) ? b.input : {} });
  }
}
