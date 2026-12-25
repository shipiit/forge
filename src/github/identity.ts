import type { OctokitLike } from './pr.js';

/**
 * Which account Forge is posting as, and whether something was written by it.
 *
 * Forge keeps state in its own comments: the commit it last reviewed, the
 * fingerprint of each finding. Anyone can write a comment containing the same
 * text, so a marker only counts when its author is this account.
 */

export interface Author {
  login?: string | null;
  /** GraphQL's `__typename`. REST says the same thing with a `[bot]` suffix. */
  typename?: string | null;
}

const SUFFIX = /\[bot\]$/i;
const bare = (login: string): string => login.replace(SUFFIX, '').toLowerCase();

const known = new WeakMap<object, Promise<string | undefined>>();

async function lookUp(octokit: OctokitLike): Promise<string | undefined> {
  try {
    const res = await octokit.graphql?.('query { viewer { login } }');
    const viewer: unknown = typeof res === 'object' && res !== null ? Reflect.get(res, 'viewer') : undefined;
    const login: unknown = typeof viewer === 'object' && viewer !== null ? Reflect.get(viewer, 'login') : undefined;
    return typeof login === 'string' && login ? login : undefined;
  } catch {
    return undefined;
  }
}

/** The login behind this client's token, or undefined when GitHub will not say. */
export function whoAmI(octokit: OctokitLike): Promise<string | undefined> {
  let me = known.get(octokit);
  if (!me) {
    me = lookUp(octokit);
    known.set(octokit, me);
  }
  return me;
}

export function isBot(author: Author): boolean {
  return author.typename === 'Bot' || SUFFIX.test(author.login ?? '');
}

/**
 * Whether `author` is the account `me`.
 *
 * GraphQL drops the `[bot]` suffix REST uses, so logins are compared without it.
 * A person can hold the login an app's name leaves free, so when `me` is a bot
 * the author has to be one too. Unknown never matches.
 */
export function isMine(author: Author, me: string | undefined): boolean {
  if (!me || !author.login || bare(author.login) !== bare(me)) return false;
  return isBot(author) || !SUFFIX.test(me);
}
