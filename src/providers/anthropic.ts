import Anthropic from '@anthropic-ai/sdk';
import type { ChatRequest, ChatResult, LLMClient, Msg, ProviderId, StopReason, ToolSpec, Usage } from './types.js';
import { alwaysThinks, latestClaude, parseEffort, ROOM_TO_THINK, takesEffort, takesRefusalFallback, type Effort } from './claudeModels.js';
import { clampMaxTokens } from './limits.js';
import { timeoutMs } from './openai.js';


const REFUSAL_FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/** Minimal shape of the Anthropic Messages API we depend on (for testability). */
export interface AnthropicLike {
  messages: {
    create(body: Record<string, unknown>, options?: { headers?: Record<string, string> }): Promise<AnthropicResponse>;
  };
}

interface AnthropicTokens {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

interface AnthropicResponse {
  content: Array<
    | { type: 'text'; text: string }
    | { type: 'thinking'; thinking: string }
    | { type: 'redacted_thinking'; data?: string }
    | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
    | { type: 'fallback'; from?: { model: string }; to?: { model: string } }
  >;
  stop_reason: string | null;
  stop_details?: { category?: string | null; explanation?: string | null } | null;
  /** The top-level counts are of the attempt that answered; `iterations` has every attempt. */
  usage: AnthropicTokens & { iterations?: Array<AnthropicTokens & { type: string }> | null };
}

/** Blocks that only mean something to Anthropic, and must go back where they were. */
const RETURNED_AS_SENT: ReadonlySet<string> = new Set(['thinking', 'redacted_thinking', 'fallback']);

/** What the whole request used, a declined attempt included. */
function usageOf(u: AnthropicResponse['usage']): Usage {
  const attempts = u.iterations?.some((i) => i.type === 'fallback_message') ? u.iterations : [u];
  const sum = (count: (t: AnthropicTokens) => number | undefined) => attempts.reduce((n, t) => n + (count(t) ?? 0), 0);
  const read = sum((t) => t.cache_read_input_tokens);
  const write = sum((t) => t.cache_creation_input_tokens);
  return {
    inputTokens: sum((t) => t.input_tokens),
    outputTokens: sum((t) => t.output_tokens),
    ...(read ? { cacheReadTokens: read } : {}),
    ...(write ? { cacheWriteTokens: write } : {}),
  };
}

/** The turn as Anthropic sent it, when it was kept. */
function sentByAnthropic(m: Msg): unknown[] | undefined {
  for (const p of m.content) if (p.type === 'verbatim' && p.provider === 'anthropic') return p.content;
  return undefined;
}

/** Map our normalized messages to Anthropic's MessageParam content blocks. */
export function toAnthropicMessages(messages: Msg[]): Array<Record<string, unknown>> {
  return messages.map((m) => ({
    role: m.role,
    content: sentByAnthropic(m) ?? m.content.flatMap((part) => {
      switch (part.type) {
        case 'verbatim':
          return [];
        case 'text':
          return { type: 'text', text: part.text };
        case 'image':
          return { type: 'image', source: { type: 'base64', media_type: part.mime, data: part.dataB64 } };
        case 'tool_use':
          return { type: 'tool_use', id: part.id, name: part.name, input: part.args };
        case 'tool_result':
          return {
            type: 'tool_result',
            tool_use_id: part.toolCallId,
            content: part.content,
            ...(part.isError ? { is_error: true } : {}),
          };
      }
    }),
  }));
}

export function toAnthropicTools(tools: ToolSpec[]): Array<Record<string, unknown>> {
  return tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
}

/**
 * Mark the stable request prefix with `cache_control` breakpoints so Anthropic
 * bills a repeated prefix at ~10% of input and serves it faster.
 *
 * The agent loop resends the whole conversation every turn behind an unchanging
 * prefix — the system prompt plus every tool schema — so that prefix is exactly
 * what caching is for. Anthropic caches the tools array up to and including the
 * marked block, so one breakpoint on the LAST tool covers all of them; the system
 * prompt is promoted from a bare string to a single text block so its breakpoint
 * has somewhere to live.
 */
export function applyPromptCaching(
  system: string,
  tools: Array<Record<string, unknown>>,
): { system: unknown; tools: Array<Record<string, unknown>> } {
  const cachedSystem = system
    ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }]
    : system;
  const cachedTools = tools.length
    ? [...tools.slice(0, -1), { ...tools[tools.length - 1]!, cache_control: { type: 'ephemeral' } }]
    : tools;
  return { system: cachedSystem, tools: cachedTools };
}

/**
 * Put a rolling cache breakpoint at the end of the conversation.
 *
 * Caching the system prompt and tools alone is only half the win: the agent loop
 * resends the ENTIRE growing transcript every turn, and by iteration 20 that
 * transcript dwarfs the static prefix. Marking the last block of the last message
 * makes each turn write a cache entry covering everything up to that point, which
 * the NEXT turn then reads at ~10% of the input rate. Net effect over a long run
 * is close to paying full price only for the newest turn.
 *
 * Anthropic allows four breakpoints; this uses one, leaving system + tools + one
 * spare. Mutates nothing — returns a new array.
 */
export function applyConversationCaching(
  messages: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  if (messages.length === 0) return messages;
  const out = [...messages];
  const last = { ...out[out.length - 1]! };
  const content = last.content;
  if (!Array.isArray(content) || content.length === 0) return messages;

  const blocks = [...content];
  const tail = blocks[blocks.length - 1];
  if (typeof tail !== 'object' || tail === null) return messages;
  blocks[blocks.length - 1] = { ...(tail as object), cache_control: { type: 'ephemeral' } };
  last.content = blocks;
  out[out.length - 1] = last;
  return out;
}

export function mapAnthropicStop(reason: string | null): StopReason {
  if (reason === 'tool_use') return 'tool_use';
  if (reason === 'max_tokens' || reason === 'model_context_window_exceeded') return 'max_tokens';
  return 'end';
}

export function fromAnthropicResponse(res: AnthropicResponse): ChatResult {
  let text = '';
  let reasoning = '';
  const toolCalls = [];
  for (const block of res.content) {
    if (block.type === 'text') text += block.text;
    else if (block.type === 'thinking') reasoning += block.thinking;
    else if (block.type === 'tool_use') toolCalls.push({ id: block.id, name: block.name, args: block.input });
  }
  return {
    text,
    toolCalls,
    usage: usageOf(res.usage),
    stopReason: mapAnthropicStop(res.stop_reason),
    ...(reasoning ? { reasoning } : {}),
    ...(res.content.some((b) => RETURNED_AS_SENT.has(b.type))
      ? { verbatim: { type: 'verbatim' as const, provider: 'anthropic' as const, content: res.content } }
      : {}),
  };
}

/** A refusal arrives as a success with nothing in it, which read as an answer says "no problems found". */
export function declined(model: string, details: AnthropicResponse['stop_details']): string {
  const why = [details?.category, details?.explanation].filter(Boolean).join(': ');
  return (
    `${model} declined this request${why ? ` (${why})` : ''}. There is no answer to use. ` +
    'Set FORGE_FALLBACK_PROVIDERS to have another provider take over when this happens.'
  );
}

/**
 * The `thinking` setting for a model, or undefined when it is off.
 *
 * Models from 4.6 on decide for themselves how much to think, and from 4.7 on a
 * fixed budget is an error, so there the budget only says whether to think.
 */
export function thinkingFor(model: string, budget: number): Record<string, unknown> | undefined {
  if (!(budget > 0)) return undefined;
  return takesEffort(model) ? { type: 'adaptive' } : { type: 'enabled', budget_tokens: budget };
}

export interface AnthropicOptions {
  apiKey?: string;
  model?: string;
  client?: AnthropicLike;
  /** Mark the stable prefix as cacheable (default true). */
  promptCaching?: boolean;
  /** When > 0, enable extended thinking, with this token budget on models that take one. */
  thinkingBudget?: number;
  /** How hard to work, on models that take it; the model's own default when unset. */
  effort?: string;
  /** Let Anthropic retry a declined request on another of its models (default true). */
  refusalFallback?: boolean;
}

export class AnthropicAdapter implements LLMClient {
  readonly id: ProviderId = 'anthropic';
  readonly supportsVision = true;
  readonly model: string;
  private client: AnthropicLike;
  private promptCaching: boolean;
  private thinkingBudget: number;
  private effort: Effort | undefined;
  private refusalFallback: boolean;

  constructor(opts: AnthropicOptions = {}) {
    this.model = latestClaude(opts.model || process.env.ANTHROPIC_MODEL || 'opus');
    this.promptCaching = opts.promptCaching ?? process.env.FORGE_PROMPT_CACHE !== '0';
    this.thinkingBudget = opts.thinkingBudget ?? Number(process.env.FORGE_THINKING_BUDGET || 0);
    this.effort = parseEffort(opts.effort ?? process.env.FORGE_EFFORT);
    this.refusalFallback = (opts.refusalFallback ?? process.env.FORGE_REFUSAL_FALLBACK !== '0') && takesRefusalFallback(this.model);
    // Same reasoning as the OpenAI adapter: without a timeout the SDK default
    // plus its retries turns a stalled endpoint into half an hour of silence.
    this.client =
      opts.client ??
      (new Anthropic({ apiKey: opts.apiKey, timeout: timeoutMs(), maxRetries: 0 }) as unknown as AnthropicLike);
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    let maxTokens = clampMaxTokens(this.model, req.maxTokens + (alwaysThinks(this.model) ? ROOM_TO_THINK : 0));
    const baseTools = toAnthropicTools(req.tools);

    const { system, tools } = this.promptCaching
      ? applyPromptCaching(req.system, baseTools)
      : { system: req.system, tools: baseTools };

    const wire = toAnthropicMessages(req.messages);
    const body: Record<string, unknown> = {
      model: this.model,
      system,
      messages: this.promptCaching ? applyConversationCaching(wire) : wire,
      tools,
    };

    const thinking = thinkingFor(this.model, this.thinkingBudget);
    if (thinking) {
      // max_tokens must exceed the thinking budget — the budget is spent from it.
      if (thinking.type === 'enabled') maxTokens = Math.max(maxTokens, this.thinkingBudget + 1024);
      body.thinking = thinking;
    }
    body.max_tokens = maxTokens;
    if (this.effort && takesEffort(this.model)) body.output_config = { effort: this.effort };
    if (this.refusalFallback) body.fallbacks = 'default';

    const res = await this.client.messages.create(body, this.refusalFallback ? { headers: { 'anthropic-beta': REFUSAL_FALLBACK_BETA } } : undefined);
    if (res.stop_reason === 'refusal') throw new Error(declined(this.model, res.stop_details));
    return fromAnthropicResponse(res);
  }
}
