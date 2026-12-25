/** Making guessing slow, and making sure slow guessing cannot stop the process. All in memory: it protects one process. */

const MAX_ATTEMPTS = 8;
const LOCKOUT_MS = 60_000;
const MAX_NAMES = 5000;

const failures = new Map<string, { count: number; until: number }>();

/** Failed attempts per username, so one account under attack does not lock out the rest. */
export const throttle = {
  blocked(name: string, now = Date.now()): boolean {
    const seen = failures.get(name);
    return seen !== undefined && seen.until > now && seen.count >= MAX_ATTEMPTS;
  },
  failed(name: string, now = Date.now()): void {
    const seen = failures.get(name);
    failures.delete(name);
    failures.set(name, { count: seen && seen.until > now ? seen.count + 1 : 1, until: now + LOCKOUT_MS });
    // Anybody can send names nobody has. The oldest go first.
    for (const oldest of failures.keys()) {
      if (failures.size <= MAX_NAMES) break;
      failures.delete(oldest);
    }
  },
  clear(name: string): void {
    failures.delete(name);
  },
};

/** One hash takes 32 MB and a thread that reading files needs too. */
const AT_ONCE = 2;
const MAX_WAITING = 24;
let running = 0;
const waiting: Array<() => void> = [];

/** Run something that hashes a password, in turn. Undefined when too many are waiting already. */
export async function hashing<T>(fn: () => Promise<T>): Promise<{ value: T } | undefined> {
  if (running >= AT_ONCE) {
    if (waiting.length >= MAX_WAITING) return undefined;
    // Woken by the one that finishes, which hands over its place.
    await new Promise<void>((go) => waiting.push(go));
  } else {
    running++;
  }
  try {
    return { value: await fn() };
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}
