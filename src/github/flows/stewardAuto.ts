import { isBot, isMine, whoAmI } from '../identity.js';
import { isNamed } from '../names.js';
import { hasWriteAccess } from '../permissions.js';
import { STEWARD_MARKER, type StewardAuto } from '../steward.js';
import type { PullAt } from './branchWork.js';
import { findOwnOrThrow } from './comments.js';
import type { HandlerDeps } from './deps.js';
import { addLabel, openPull, writeSteward } from './stewardState.js';

/** Looking after a pull request that nobody asked Forge to look after. */

/**
 * Whether the settings put this pull request in Forge's care.
 *
 * Only where it never was: one that somebody stopped, or that was handed over,
 * keeps its comment and is not taken back. Nobody typed a command here, so
 * whoever opened it has to be trusted, and any doubt is a no.
 */
export async function mayAdopt(deps: HandlerDeps, at: PullAt, auto: StewardAuto): Promise<boolean> {
  if (!auto.people && auto.bots.length === 0) return false;
  try {
    if (await findOwnOrThrow(deps.octokit, { owner: at.owner, repo: at.repo, issueNumber: at.pullNumber }, STEWARD_MARKER)) return false;
    const pr = await openPull(deps, at);
    const login = pr?.user?.login;
    if (!pr || pr.draft || !login) return false;
    if (isBot({ login })) return isNamed(login, auto.bots) && !isMine({ login }, await whoAmI(deps.octokit));
    return auto.people && (await hasWriteAccess(deps.octokit, at.owner, at.repo, login, deps.log));
  } catch (err) {
    deps.log(`steward: not starting on #${at.pullNumber} (${err instanceof Error ? err.message : 'unknown'})`);
    return false;
  }
}

const adopting = new Set<string>();

/** Take it on, once, however many events ask. False when it is not Forge's to take. */
export async function adopt(deps: HandlerDeps, at: PullAt, auto: StewardAuto): Promise<boolean> {
  const key = `${at.owner}/${at.repo}#${at.pullNumber}`;
  if (adopting.has(key)) return false;
  adopting.add(key);
  try {
    if (!(await mayAdopt(deps, at, auto))) return false;
    await writeSteward(deps, at, { on: true, pushes: 0, log: ['Started because of `steward_auto` in `.github/agent.yml`.'] });
    await addLabel(deps, at);
    return true;
  } finally {
    adopting.delete(key);
  }
}
