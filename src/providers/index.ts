import type { LLMClient, ProviderId } from './types.js';
import { FakeLLMClient } from './fake.js';
import { AnthropicAdapter } from './anthropic.js';
import { OpenAIAdapter } from './openai.js';
import { GeminiAdapter } from './gemini.js';
import { VertexAdapter } from './vertex.js';
import { BedrockAdapter } from './bedrock.js';
import { COMPATIBLE_PROVIDERS, createCompatibleClient, isCompatibleProvider } from './compatible.js';
import { FallbackClient } from './fallback.js';
import { ClaudeCodeAdapter } from './claudeCode/index.js';
import { findClaude } from './claudeCode/program.js';

export interface ProviderConfig {
  provider: ProviderId;
  /** Model id (provider-specific). Optional; adapters fall back to a default. */
  model?: string;
}

export const SUPPORTED_PROVIDERS: ProviderId[] = [
  'anthropic',
  'claude-code',
  'openai',
  'gemini',
  'vertex',
  'bedrock',
  'groq',
  'together',
  'ollama',
  'openai-compatible',
  'fake',
];

/**
 * What each provider needs from the environment. Used both to fail fast with an
 * actionable message and to power `forge doctor`.
 */
export interface ProviderRequirement {
  label: string;
  /** Credential env vars; at least one must be set. Empty = nothing required. */
  credentials: string[];
  /** Extra required env vars (all of them, not any). */
  required?: string[];
  /** Env var that overrides the model id. */
  modelEnv?: string;
}

export const PROVIDER_REQUIREMENTS: Record<string, ProviderRequirement> = {
  anthropic: { label: 'Anthropic', credentials: ['ANTHROPIC_API_KEY'], modelEnv: 'ANTHROPIC_MODEL' },
  'claude-code': { label: 'Claude Code (your own subscription)', credentials: ['CLAUDE_CODE_OAUTH_TOKEN'], modelEnv: 'FORGE_CLAUDE_CODE_MODEL' },
  openai: { label: 'OpenAI', credentials: ['OPENAI_API_KEY'], modelEnv: 'OPENAI_MODEL' },
  gemini: { label: 'Gemini API', credentials: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'], modelEnv: 'GEMINI_MODEL' },
  vertex: {
    label: 'Vertex AI',
    credentials: ['GOOGLE_APPLICATION_CREDENTIALS', 'VERTEX_CREDENTIALS_JSON'],
    required: ['VERTEX_PROJECT'],
    modelEnv: 'VERTEX_MODEL',
  },
  bedrock: { label: 'AWS Bedrock', credentials: [], required: ['AWS_REGION'], modelEnv: 'BEDROCK_MODEL_ID' },
  groq: { label: 'Groq', credentials: ['GROQ_API_KEY'], modelEnv: 'GROQ_MODEL' },
  together: {
    label: 'Together AI',
    credentials: ['TOGETHER_API_KEY', 'TOGETHERAI_API_KEY'],
    modelEnv: 'TOGETHER_MODEL',
  },
  ollama: { label: 'Ollama (local)', credentials: [], modelEnv: 'OLLAMA_MODEL' },
  'openai-compatible': {
    label: 'OpenAI-compatible endpoint',
    credentials: [],
    required: ['OPENAI_COMPATIBLE_BASE_URL'],
    modelEnv: 'OPENAI_COMPATIBLE_MODEL',
  },
  fake: { label: 'Fake (no credentials)', credentials: [] },
};

/**
 * The provider to use. The Action always names one, `anthropic` unless the
 * workflow says otherwise, so a Claude Code token on its own is what tells
 * which kind of Claude is meant.
 */
export function chooseProvider(asked: string | undefined, env: NodeJS.ProcessEnv = process.env): ProviderId {
  const onlyToken = Boolean(env.CLAUDE_CODE_OAUTH_TOKEN) && !env.ANTHROPIC_API_KEY;
  if (onlyToken && (!asked || asked === 'anthropic')) return 'claude-code';
  return (asked || 'anthropic') as ProviderId;
}

export interface CheckResult {
  provider: ProviderId;
  label: string;
  ok: boolean;
  /** Human-readable problems, empty when ok. */
  problems: string[];
  /** Env vars that are set (names only — never values). */
  satisfied: string[];
}

/**
 * Validate a provider's environment without making a network call. Returns the
 * problems rather than throwing, so `forge doctor` can report every provider.
 */
export function checkProvider(provider: ProviderId, env: NodeJS.ProcessEnv = process.env): CheckResult {
  const req = PROVIDER_REQUIREMENTS[provider];
  if (!req) {
    return {
      provider,
      label: provider,
      ok: false,
      problems: [`Unknown provider: ${provider}. Supported: ${SUPPORTED_PROVIDERS.join(', ')}`],
      satisfied: [],
    };
  }
  const problems: string[] = [];
  const satisfied: string[] = [];

  if (req.credentials.length > 0) {
    const found = req.credentials.filter((n) => env[n]);
    if (found.length === 0) {
      problems.push(`Missing credentials for ${req.label}. Set one of: ${req.credentials.join(', ')}`);
    } else {
      satisfied.push(...found);
    }
  }
  for (const name of req.required ?? []) {
    if (env[name]) satisfied.push(name);
    else problems.push(`${req.label} requires ${name}.`);
  }
  if (provider === 'claude-code') {
    if (problems.length > 0) problems.push('Make one with `claude setup-token` in your own terminal.');
    const { problem } = findClaude(env);
    if (problem) problems.push(problem);
  }
  if (provider === 'anthropic' && env.ANTHROPIC_API_KEY?.startsWith('sk-ant-oat')) {
    problems.push('ANTHROPIC_API_KEY holds a Claude Code token, which only works through Claude Code. Set it as CLAUDE_CODE_OAUTH_TOKEN and use LLM_PROVIDER=claude-code.');
  }
  if (req.modelEnv && env[req.modelEnv]) satisfied.push(req.modelEnv);

  return { provider, label: req.label, ok: problems.length === 0, problems, satisfied };
}

/** A built-in demo script so `--provider fake` runs end-to-end with no credentials. */
function demoScript(task: string) {
  const fileMatch = task.match(/\b([\w./-]+\.\w+)\b/);
  const file = fileMatch?.[1] ?? 'FORGE_NOTES.md';
  return [
    {
      text: `I'll create ${file} to satisfy the task.`,
      toolCalls: [
        {
          id: 'demo1',
          name: 'write_file',
          args: { path: file, content: `# Created by ShipIT Forge (demo)\n\nTask: ${task}\n` },
        },
      ],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: 'tool_use' as const,
    },
    {
      text: `Done. Created ${file} for the task: "${task}".`,
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: 'end' as const,
    },
  ];
}

/** Construct a single adapter, with no fallback wrapping. */
export function createSingleClient(config: ProviderConfig, opts: { demoTask?: string } = {}, env: NodeJS.ProcessEnv = process.env): LLMClient {
  const provider = config.provider;

  if (provider === 'fake') {
    return new FakeLLMClient(opts.demoTask ? demoScript(opts.demoTask) : []);
  }

  const check = checkProvider(provider, env);
  if (!check.ok) throw new Error(check.problems.join(' '));

  switch (provider) {
    case 'anthropic':
      return new AnthropicAdapter({ apiKey: env.ANTHROPIC_API_KEY, model: config.model });
    case 'claude-code':
      return new ClaudeCodeAdapter({ model: config.model, env });
    case 'openai':
      return new OpenAIAdapter({ apiKey: env.OPENAI_API_KEY, model: config.model });
    case 'gemini':
      return new GeminiAdapter({ model: config.model });
    case 'vertex':
      return new VertexAdapter({ model: config.model });
    case 'bedrock':
      return new BedrockAdapter({ model: config.model });
    default:
      if (isCompatibleProvider(provider)) {
        return createCompatibleClient(COMPATIBLE_PROVIDERS[provider]!, { model: config.model });
      }
      throw new Error(`Unknown provider: ${provider as string}. Supported: ${SUPPORTED_PROVIDERS.join(', ')}`);
  }
}

/**
 * Build an {@link LLMClient} from configuration. The provider is chosen by
 * `config.provider`; credentials are read from the standard environment
 * variables for that provider (see README) and validated up front so a
 * misconfiguration fails with an actionable message instead of an SDK stack
 * trace mid-run.
 *
 * Set `FORGE_FALLBACK_PROVIDERS` (comma-separated) to keep a run alive when the
 * primary provider fails hard — e.g. `FORGE_FALLBACK_PROVIDERS=bedrock,openai`.
 * Fallbacks that are not themselves configured are skipped silently rather than
 * breaking startup.
 */
/**
 * A client that exists so a keyless run can still do the free half.
 *
 * The scanners need no model call — that is their whole point — but building
 * the deps needs a client, and constructing a real one without a credential
 * throws. So a repository that wants only the security scan could not have it,
 * which made "no model call, no token cost" true and useless at the same time.
 *
 * This stands in for the real one. Anything that actually asks it to think
 * fails with the original message, at the point where a credential was
 * genuinely required rather than at startup.
 */
export function unconfiguredClient(provider: ProviderId, reason: string): LLMClient {
  return {
    id: provider,
    supportsVision: false,
    model: 'unconfigured',
    chat() {
      return Promise.reject(new Error(reason));
    },
  };
}

/**
 * Build a client, or one that only fails when something asks it to think.
 *
 * Used where a run may turn out not to need a model at all. Never used where
 * one is definitely needed: there, failing at startup with the missing-key
 * message is the more useful failure.
 */
export function createLLMClientOrStub(
  config: ProviderConfig,
  log: (msg: string) => void = () => {},
): LLMClient {
  try {
    return createLLMClient(config);
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'No model provider is configured.';
    log(`no model provider configured (${reason}) — deterministic scans will still run`);
    return unconfiguredClient(config.provider, reason);
  }
}

export function createLLMClient(
  config: ProviderConfig,
  opts: { demoTask?: string; log?: (msg: string) => void } = {},
): LLMClient {
  const primary = createSingleClient(config, opts);

  const chain = (process.env.FORGE_FALLBACK_PROVIDERS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((p) => p !== config.provider) as ProviderId[];
  if (chain.length === 0) return primary;

  const fallbacks: LLMClient[] = [];
  for (const id of chain) {
    try {
      fallbacks.push(createSingleClient({ provider: id }, opts));
    } catch (err) {
      opts.log?.(`fallback provider ${id} unavailable: ${(err as Error).message}`);
    }
  }
  return fallbacks.length > 0 ? new FallbackClient(primary, fallbacks, opts.log) : primary;
}

export { FakeLLMClient } from './fake.js';
export { FallbackClient } from './fallback.js';
