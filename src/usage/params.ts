import { BadRequest } from './http.js';
import type { Window } from './queries/window.js';

/** Reading a query string. Whatever is not what it should be is refused here, so no query has to wonder. */

export const text = (url: URL, key: string): string | undefined => url.searchParams.get(key)?.slice(0, 200) || undefined;

export function required(url: URL, key: string): string {
  const value = text(url, key);
  if (!value) throw new BadRequest(`${key} is required`);
  return value;
}

export function int(url: URL, key: string, min: number, max: number): number | undefined {
  const raw = url.searchParams.get(key);
  if (raw === null || raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min) throw new BadRequest(`${key} must be a whole number of at least ${min}`);
  return Math.min(n, max);
}

export function oneOf<T extends string>(url: URL, key: string, allowed: readonly T[]): T | undefined {
  const raw = url.searchParams.get(key);
  if (!raw) return undefined;
  const found = allowed.find((a) => a === raw);
  if (!found) throw new BadRequest(`${key} must be one of: ${allowed.join(', ')}`);
  return found;
}

const LONGEST_DAYS = 36_500;
const HALF_DAY_MIN = 14 * 60;

/** The filters every view shares. */
export function windowFrom(url: URL): Window & { limit?: number; before?: string } {
  const repo = text(url, 'repo');
  // `owner/name` in one field is what the page sends, because that is how a
  // person refers to a repository.
  const [owner, name] = repo?.includes('/') ? repo.split('/') : [text(url, 'owner'), repo];
  const tz = int(url, 'tz', -HALF_DAY_MIN, Number.MAX_SAFE_INTEGER);
  if (tz !== undefined && tz > HALF_DAY_MIN) throw new BadRequest('tz is minutes from UTC');
  const all = {
    days: (int(url, 'days', 0, LONGEST_DAYS) ?? 30) || undefined,
    shift: int(url, 'shift', 0, LONGEST_DAYS),
    limit: int(url, 'limit', 1, 500),
    pr: int(url, 'pr', 1, Number.MAX_SAFE_INTEGER),
    tz,
    owner,
    repo: name,
    flow: text(url, 'flow'),
    skill: text(url, 'skill'),
    status: text(url, 'status'),
    model: text(url, 'model'),
    actor: text(url, 'actor'),
    trigger: text(url, 'trigger'),
    q: text(url, 'q'),
    before: text(url, 'before'),
  };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined && v !== ''));
}
