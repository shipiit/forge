import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenAI } from '@google/genai';
import OpenAI from 'openai';
import { CURRENT_CLAUDE } from './providers/claudeModels.js';
import { COMPATIBLE_PROVIDERS } from './providers/compatible.js';
import { checkProvider, createSingleClient } from './providers/index.js';
import { clampMaxTokens } from './providers/limits.js';
import type { ProviderId } from './providers/types.js';
import { priceOf } from './util/cost.js';
import { redactSecrets } from './util/resilience.js';

/** `forge models`: what each provider offers right now, asked from the provider itself wherever it can say. */

export interface ModelInfo {
  id: string;
  name?: string;
  context?: number;
  output?: number;
  /** USD per million tokens, when Forge knows it. */
  price?: { in: number; out: number };
  isDefault?: boolean;
}

export interface ModelList {
  provider: ProviderId;
  /** Whether the provider was asked, rather than a list that came with Forge. */
  live: boolean;
  models: ModelInfo[];
  problem?: string;
}

interface ClaudeModel { id: string; display_name?: string; max_input_tokens?: number | null; max_tokens?: number | null }
interface GeminiModel { name?: string; displayName?: string; inputTokenLimit?: number; outputTokenLimit?: number; supportedActions?: string[] }

/** The calls that go out, so that a test can stand in for them. */
export interface ModelSource {
  anthropic(env: NodeJS.ProcessEnv): Promise<{ data: ClaudeModel[] }>;
  openai(opts: { apiKey: string; baseURL?: string }): AsyncIterable<{ id: string }>;
  gemini(env: NodeJS.ProcessEnv, vertex: boolean): AsyncIterable<GeminiModel>;
}

const TIMEOUT = 20_000;

const providers: ModelSource = {
  anthropic: (env) => new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: TIMEOUT, maxRetries: 1 }).get('/v1/models', { query: { limit: 1000 } }),
  async *openai(opts) {
    yield* await new OpenAI({ ...opts, timeout: TIMEOUT, maxRetries: 1 }).models.list();
  },
  async *gemini(env, vertex) {
    const ai = vertex
      ? new GoogleGenAI({ vertexai: true, project: env.VERTEX_PROJECT, location: env.VERTEX_LOCATION || 'us-central1' })
      : new GoogleGenAI({ apiKey: env.GEMINI_API_KEY || env.GOOGLE_API_KEY });
    yield* await ai.models.list();
  },
};

const ON_BEDROCK = ['openai.gpt-oss-120b-1:0', 'openai.gpt-oss-20b-1:0', 'google.gemma-3-27b-it', 'google.gemma-3-12b-it', 'google.gemma-3-4b-it'];

/** Ids OpenAI lists next to its chat models, for other jobs. */
const NOT_CHAT = /embedding|whisper|tts|dall-e|image|moderation|audio|realtime|transcribe|sora|davinci|babbage/i;

async function collect<T>(items: AsyncIterable<T>): Promise<T[]> {
  const all: T[] = [];
  for await (const item of items) all.push(item);
  return all;
}

async function ask(provider: ProviderId, env: NodeJS.ProcessEnv, source: ModelSource): Promise<ModelInfo[]> {
  if (provider === 'anthropic') {
    const { data } = await source.anthropic(env);
    return data.map((m) => ({ id: m.id, ...(m.display_name ? { name: m.display_name } : {}), ...(m.max_input_tokens ? { context: m.max_input_tokens } : {}), ...(m.max_tokens ? { output: m.max_tokens } : {}) }));
  }
  if (provider === 'gemini' || provider === 'vertex') {
    const all = await collect(source.gemini(env, provider === 'vertex'));
    return all
      .filter((m) => m.name && (!m.supportedActions || m.supportedActions.includes('generateContent')))
      .map((m) => ({ id: (m.name ?? '').replace(/^.*models\//, ''), ...(m.displayName ? { name: m.displayName } : {}), ...(m.inputTokenLimit ? { context: m.inputTokenLimit } : {}), ...(m.outputTokenLimit ? { output: m.outputTokenLimit } : {}) }));
  }
  const spec = COMPATIBLE_PROVIDERS[provider];
  const apiKey = (spec ? spec.keyEnv.map((n) => env[n]).find(Boolean) : env.OPENAI_API_KEY) || 'not-needed';
  const all = await collect(source.openai({ apiKey, ...(spec ? { baseURL: spec.baseURL } : {}) }));
  return all.filter((m) => !NOT_CHAT.test(m.id)).map((m) => ({ id: m.id })).sort((a, b) => a.id.localeCompare(b.id));
}

/** The list that came with Forge, where there is nobody to ask: a Claude Code token is for Claude Code alone. */
function builtIn(provider: ProviderId): ModelInfo[] | undefined {
  if (provider === 'claude-code') return Object.values(CURRENT_CLAUDE).map((id) => ({ id, context: 1_000_000, output: clampMaxTokens(id, Infinity) }));
  if (provider === 'bedrock') return ON_BEDROCK.map((id) => ({ id }));
  return undefined;
}

function defaultModel(provider: ProviderId, env: NodeJS.ProcessEnv): string | undefined {
  if (provider === 'claude-code') return env.FORGE_CLAUDE_CODE_MODEL || CURRENT_CLAUDE.opus;
  try {
    return createSingleClient({ provider }, {}, env).model;
  } catch {
    return undefined;
  }
}

export async function listModels(provider: ProviderId, env: NodeJS.ProcessEnv = process.env, source: ModelSource = providers): Promise<ModelList> {
  const known = builtIn(provider);
  const { ok, problems } = checkProvider(provider, env);
  if (!known && !ok) return { provider, live: false, models: [], problem: problems.join(' ') };
  try {
    const used = defaultModel(provider, env);
    const models = known ?? (await ask(provider, env, source));
    return {
      provider,
      live: !known,
      models: models.map((m) => {
        const price = priceOf(m.id);
        return { ...m, ...(price ? { price } : {}), ...(m.id === used ? { isDefault: true } : {}) };
      }),
    };
  } catch (err) {
    return { provider, live: true, models: [], problem: redactSecrets(err instanceof Error ? err.message : 'It did not answer.', env) };
  }
}

const tokens = (n: number): string => (n >= 1_000_000 ? `${Math.round(n / 100_000) / 10}M` : `${Math.round(n / 1000)}K`);

export function renderModels(lists: ModelList[]): string {
  const lines = lists.flatMap(({ provider, live, models, problem }) => {
    const title = `${provider}${problem ? '' : live ? ' — asked just now' : ' — built in'}`;
    if (problem) return [title, `  ${problem}`, ''];
    if (models.length === 0) return [title, '  None that can chat.', ''];
    const rows = models.map((m) => [
      m.id,
      m.name ?? '',
      m.context ? `${tokens(m.context)} in${m.output ? `, ${tokens(m.output)} out` : ''}` : '',
      m.price ? `$${m.price.in} / $${m.price.out}` : '',
      m.isDefault ? 'default' : '',
    ]);
    const widths = [0, 1, 2, 3].map((i) => Math.max(...rows.map((r) => (r[i] ?? '').length)));
    return [title, ...rows.map((r) => `  ${r.map((c, i) => c.padEnd(widths[i] ?? 0)).join('  ').trimEnd()}`), ''];
  });
  return ['', ...lines, 'Prices are dollars per million tokens, in / out. Use one with --model, `model:` in agent.yml, or FORGE_MODEL.', ''].join('\n');
}
