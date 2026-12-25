/** What a Claude model accepts, by its id. Every one of these differs between generations, and the wrong setting is a 400. */

const FIFTH_GENERATION = /claude-[a-z]+-[5-9](?!\d)/i;
const FOUR_SIX_OR_LATER = /claude-[a-z]+-(4-[6-9](?!\d)|[5-9](?!\d))/i;
const HAS_REFUSAL_FALLBACK = /claude-(fable-5|opus-5|sonnet-5-[5-9])(?!\d)/i;

/** Whether the model thinks on every request, out of the same output budget as its answer. */
export const alwaysThinks = (model: string): boolean => FIFTH_GENERATION.test(model);

/** Whether the model decides how much to think, and takes `effort` in place of a token budget. */
export const takesEffort = (model: string): boolean => FOUR_SIX_OR_LATER.test(model);

/** Whether Anthropic can hand a request this model declined to another one, inside the same call. */
export const takesRefusalFallback = (model: string): boolean => HAS_REFUSAL_FALLBACK.test(model);

/** Added to the output budget of a model that always thinks, since it spends that budget thinking as well. */
export const ROOM_TO_THINK = 16_384;

/** The current model of each family, for the names people use. */
export const CURRENT_CLAUDE = { fable: 'claude-fable-5-2', opus: 'claude-opus-5-6', sonnet: 'claude-sonnet-5-6', haiku: 'claude-haiku-5-5' };

/** The full id behind a family name; anything else is taken as an id. */
export function latestClaude(name: string): string {
  const family = name.trim().toLowerCase();
  return Object.entries(CURRENT_CLAUDE).find(([f]) => f === family)?.[1] ?? name.trim();
}

export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORT_LEVELS)[number];

/** The level `FORGE_EFFORT` asks for; undefined leaves the choice to the model. */
export function parseEffort(value: string | undefined): Effort | undefined {
  const asked = value?.trim().toLowerCase();
  if (!asked) return undefined;
  const level = EFFORT_LEVELS.find((l) => l === asked);
  if (!level) throw new Error(`FORGE_EFFORT is "${asked}", which is not a level. Use one of: ${EFFORT_LEVELS.join(', ')}.`);
  return level;
}
