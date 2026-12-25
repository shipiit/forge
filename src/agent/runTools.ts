import type { ChatResult, ContentPart } from '../providers/types.js';
import type { AgentEvent } from './loopTypes.js';
import type { Tool, ToolContext } from './tools/types.js';

export interface ToolRun {
  calls: ChatResult['toolCalls'];
  byName: Map<string, Tool>;
  ctx: ToolContext;
  turnIdx: number;
  onEvent?: (event: AgentEvent) => void;
  /** Called with the name of each tool that succeeded. */
  onSuccess(name: string): void;
}

/** Execute each requested tool and return the results as one user turn. */
export async function runTools({ calls, byName, ctx, turnIdx, onEvent, onSuccess }: ToolRun): Promise<ContentPart[]> {
  const resultParts: ContentPart[] = [];
  for (const call of calls) {
    onEvent?.({ type: 'tool', name: call.name, args: call.args });
    const tool = byName.get(call.name);
    if (!tool) {
      resultParts.push({ type: 'tool_result', toolCallId: call.id, content: `Unknown tool: ${call.name}`, isError: true });
      continue;
    }
    const toolStartedAt = Date.now();
    try {
      const parts = await tool.run(call.args, ctx);
      onSuccess(call.name);
      const normalized = normalizeToolResult(call.id, parts);
      resultParts.push(...normalized);
      onEvent?.({
        type: 'tool_done',
        name: call.name,
        turnIdx,
        args: call.args,
        durationMs: Date.now() - toolStartedAt,
        ok: true,
        outputBytes: normalized.reduce((sum, p) => sum + ('content' in p ? p.content.length : 0), 0),
      });
    } catch (err) {
      const message = (err as Error).message;
      onEvent?.({ type: 'tool_error', name: call.name, message });
      onEvent?.({
        type: 'tool_done',
        name: call.name,
        turnIdx,
        args: call.args,
        durationMs: Date.now() - toolStartedAt,
        ok: false,
        error: message,
        outputBytes: 0,
      });
      resultParts.push({ type: 'tool_result', toolCallId: call.id, content: `Error: ${message}`, isError: true });
    }
  }
  return resultParts;
}

/**
 * Tools may return text/image parts or pre-built tool_result parts (with an empty
 * toolCallId). Stamp the correct call id and wrap loose text/image parts in a
 * tool_result so every part is correctly attributed.
 */
function normalizeToolResult(callId: string, parts: ContentPart[]): ContentPart[] {
  const textChunks: string[] = [];
  const out: ContentPart[] = [];
  for (const part of parts) {
    if (part.type === 'tool_result') {
      out.push({ ...part, toolCallId: callId });
    } else if (part.type === 'image') {
      out.push(part);
    } else if (part.type === 'text') {
      textChunks.push(part.text);
    } else if (part.type === 'tool_use') {
      textChunks.push(`(unexpected tool_use in tool output: ${part.name})`);
    }
  }
  if (textChunks.length > 0) {
    out.unshift({ type: 'tool_result', toolCallId: callId, content: textChunks.join('\n') });
  }
  return out;
}
