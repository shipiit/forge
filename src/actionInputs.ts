import { parseToolList } from './agent/tools/registry.js';
import type { Skill } from './agent/skills.js';
import { mergeConfig, type ForgeConfig } from './config.js';

/**
 * GitHub Actions inputs → runtime settings.
 *
 * Actions exposes an input named `foo-bar` as `INPUT_FOO-BAR` — it uppercases
 * and replaces spaces, but keeps dashes. Everything here
 * is optional: with no inputs at all the behaviour is exactly the pre-existing
 * default, so adding this can't change how existing workflows run.
 *
 * Several inputs are applied by writing the corresponding env var, because that
 * is where the adapters and loop already read them from — one source of truth
 * rather than a second parallel config path.
 */

export interface ActionInputs {
  provider?: string;
  model?: string;
  /** Extra instructions appended to the system prompt. */
  extraPrompt?: string;
  allowedTools: string[];
  disallowedTools: string[];
  maxTurns?: number;
  maxNits?: number;
  triggerPhrase?: string;
  /** Name of a skill to run for this workflow (built-in or repo-committed). */
  skillName?: string;
  /** A skill defined inline in the workflow, needing no committed file. */
  inlineSkill?: Skill;
  /** Extra directory to load committed skills from. */
  skillsPath?: string;
  /** The routine from agent.yml that a schedule or a manual run starts. */
  routine?: string;
  /** Release of Claude Code to install, for the `claude-code` provider. */
  claudeCodeVersion?: string;
  /** MCP servers this workflow defines, as YAML. */
  mcpServers?: string;
}

/**
 * Read one Action input.
 *
 * The runner sets `INPUT_VERTEX-CREDENTIALS-JSON` — uppercased, spaces to
 * underscores, dashes kept. This looked for the all-underscore spelling, which
 * the runner never sets, so every multi-word input was silently empty: a
 * workflow passing `vertex-credentials-json:` got "Missing credentials" and no
 * hint as to why. The underscore form is still accepted for anyone who worked
 * around it by exporting the variable by hand.
 */
function input(name: string, env: NodeJS.ProcessEnv): string | undefined {
  const upper = name.toUpperCase();
  for (const key of [`INPUT_${upper}`, `INPUT_${upper.replace(/-/g, '_')}`]) {
    const v = env[key];
    if (v && v.trim()) return v.trim();
  }
  return undefined;
}

/** The same lookup, for callers outside this module. */
export function actionInput(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  return input(name, env);
}

function num(v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : undefined;
}

/**
 * Read inputs and apply the env-backed ones. Returns the settings that callers
 * must thread through explicitly (prompt, tools, turns).
 */
export function readActionInputs(env: NodeJS.ProcessEnv = process.env): ActionInputs {
  const set = (name: string, value: string | undefined) => {
    if (value !== undefined && !env[name]) env[name] = value;
  };

  // Env-backed knobs — read where they already belong.
  set('FORGE_MAX_OUTPUT_TOKENS', input('max-output-tokens', env));
  set('FORGE_PROMPT_CACHE', input('prompt-cache', env));
  set('FORGE_THINKING_BUDGET', input('thinking-budget', env));
  set('FORGE_EFFORT', input('effort', env));
  set('FORGE_FALLBACK_PROVIDERS', input('fallback-providers', env));
  set('ANTHROPIC_API_KEY', input('anthropic-api-key', env));
  set('CLAUDE_CODE_OAUTH_TOKEN', input('claude-code-oauth-token', env));
  set('OPENAI_API_KEY', input('openai-api-key', env));
  set('GEMINI_API_KEY', input('gemini-api-key', env));

  const maxTurns = num(input('max-turns', env));
  if (maxTurns !== undefined) set('MAX_ITERATIONS', String(maxTurns));

  const triggerPhrase = input('trigger-phrase', env)?.toLowerCase();
  if (triggerPhrase) set('FORGE_DISPLAY_HANDLE', triggerPhrase);

  // A skill can be defined right in the workflow — no committed file needed.
  // This is how an admin adds a team-wide skill without touching the repo.
  const skillPrompt = input('skill-prompt', env);
  const skillName = input('skill-name', env) ?? input('skill', env);
  const inlineSkill: Skill | undefined = skillPrompt
    ? {
        name: (input('skill-name', env) ?? 'workflow-skill').toLowerCase(),
        description: input('skill-description', env) ?? 'Defined in the workflow file.',
        prompt: skillPrompt,
        ...(input('skill-tools', env) ? { tools: parseToolList(input('skill-tools', env)) } : {}),
      }
    : undefined;

  return {
    provider: input('provider', env),
    model: input('model', env),
    extraPrompt: input('prompt', env),
    allowedTools: parseToolList(input('allowed-tools', env)),
    disallowedTools: parseToolList(input('disallowed-tools', env)),
    maxTurns,
    maxNits: num(input('max-nits', env)),
    triggerPhrase,
    skillName: skillName?.replace(/^\//, '').toLowerCase(),
    inlineSkill,
    skillsPath: input('skills-path', env),
    routine: input('routine', env),
    claudeCodeVersion: input('claude-code-version', env),
    mcpServers: input('mcp-servers', env),
  };
}

/** Inputs that say the same thing as a key in agent.yml, and win over it. */
const SAME_AS_AGENT_YML = {
  'label-trigger': 'trigger_label',
  'assignee-trigger': 'assignee_trigger',
  'base-branch': 'base_branch',
  'branch-prefix': 'branch_prefix',
  'allowed-bots': 'allowed_bots',
  'include-comments-by-actor': 'include_comments_by_actor',
  'exclude-comments-by-actor': 'exclude_comments_by_actor',
};

export function workflowConfig(config: ForgeConfig, env: NodeJS.ProcessEnv = process.env): ForgeConfig {
  const given = Object.entries(SAME_AS_AGENT_YML).flatMap(([name, key]) => {
    const value = input(name, env);
    return value === undefined ? [] : [[key, value]];
  });
  return mergeConfig(Object.fromEntries(given), config);
}

/**
 * Append workflow-supplied instructions to a base system prompt. They go last
 * and are labelled, so they take precedence over the built-in guidance the same
 * way REVIEW.md does for reviews.
 */
export function applyExtraPrompt(base: string, extra?: string): string {
  if (!extra) return base;
  return (
    `${base}\n\n# Additional instructions for this run\n\n` +
    `These come from the workflow that started this run and take precedence over ` +
    `the general guidance above.\n\n${extra}`
  );
}
