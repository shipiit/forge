import { redactSecrets } from '../util/resilience.js';
import type { OctokitLike } from './pr.js';

/**
 * Nothing Forge writes to GitHub carries a credential it holds.
 *
 * What a model says ends up in comments, reviews, check runs, issues and pull
 * requests, and a pull request can ask it to say anything. Wrapping the client
 * once covers every one of those, including the ones added later.
 */

const WRITES = /^(create|update|add|replace|set|remove|submit|merge|dismiss|request)/;
/** These address the request. Rewriting one would send it somewhere else. */
const ADDRESS = new Set(['owner', 'repo', 'head', 'base', 'ref', 'sha', 'head_sha', 'path']);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function deep(value: unknown, redact: (s: string) => string): unknown {
  if (typeof value === 'string') return redact(value);
  if (Array.isArray(value)) return value.map((v) => deep(v, redact));
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, ADDRESS.has(k) && typeof v === 'string' ? v : deep(v, redact)]),
  );
}

/** The same client, with every write redacted. `secrets` are values to remove besides the environment's. */
export function redactOutgoing(octokit: OctokitLike, secrets: string[]): OctokitLike {
  const held = Object.fromEntries(secrets.map((value, i) => [`RUN_${i}_SECRET`, value]));
  const redact = (s: string) => redactSecrets(s, { ...process.env, ...held });

  const wrapWrites = <T extends object>(namespace: T): T =>
    new Proxy(namespace, {
      get(target, name) {
        const member: unknown = Reflect.get(target, name);
        if (typeof member !== 'function' || typeof name !== 'string' || !WRITES.test(name)) return member;
        return (params: unknown, ...rest: unknown[]) => Reflect.apply(member, target, [deep(params, redact), ...rest]);
      },
    });

  return new Proxy(octokit, {
    get(target, name) {
      const member: unknown = Reflect.get(target, name);
      if (name === 'rest' && isRecord(member)) {
        return new Proxy(member, {
          get(rest, ns) {
            const namespace: unknown = Reflect.get(rest, ns);
            return typeof namespace === 'object' && namespace !== null ? wrapWrites(namespace) : namespace;
          },
        });
      }
      if (typeof member !== 'function') return member;
      if (name === 'request') {
        return (route: unknown, params: unknown) =>
          Reflect.apply(member, target, [route, typeof route === 'string' && !/^GET /i.test(route) ? deep(params, redact) : params]);
      }
      if (name === 'graphql') {
        return (query: unknown, variables: unknown) =>
          Reflect.apply(member, target, [query, typeof query === 'string' && /^\s*mutation\b/.test(query) ? deep(variables, redact) : variables]);
      }
      return member;
    },
  });
}
