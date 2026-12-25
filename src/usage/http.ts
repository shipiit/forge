import type { IncomingMessage, ServerResponse } from 'node:http';

/** What every answer from the dashboard has in common, and how a request is read safely. */

/** The request makes no sense. Its message is shown to whoever sent it. */
export class BadRequest extends Error {}

export type Headers = Record<string, string>;

export function json(res: ServerResponse, status: number, body: unknown, headers: Headers = {}): true {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
  return true;
}

const header = (req: IncomingMessage, name: string): string => {
  const value = req.headers[name];
  return (Array.isArray(value) ? value[0] : value) ?? '';
};

/** Behind a proxy this process only ever sees plain http; the proxy says what the browser used. */
export function isHttps(req: IncomingMessage): boolean {
  return header(req, 'x-forwarded-proto').split(',')[0]?.trim() === 'https';
}

/** For answers that are data. Nothing in one may run, load or be framed. */
export const DATA_POLICY = "default-src 'none'; frame-ancestors 'none'; sandbox";

/** For the page: its own files, and nothing inline. */
export const PAGE_POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; " +
  "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** For the signpost, which is one self-contained file with a style block. */
export const SIGNPOST_POLICY = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export function securityHeaders(req: IncomingMessage): Headers {
  return {
    'content-security-policy': DATA_POLICY,
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'cross-origin-opener-policy': 'same-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
    ...(isHttps(req) ? { 'strict-transport-security': 'max-age=31536000' } : {}),
  };
}

const COOKIE = 'forge_session';
/** Browsers refuse a `__Secure-` cookie that did not come over https, so nobody on the network can plant one. */
const cookieName = (req: IncomingMessage): string => (isHttps(req) ? `__Secure-${COOKIE}` : COOKIE);

export function readCookie(req: IncomingMessage): string {
  const name = `${cookieName(req)}=`;
  const found = header(req, 'cookie').split(/;\s*/).find((c) => c.startsWith(name));
  return found?.slice(name.length) ?? '';
}

/** The header that stores a session, or with an empty token the one that ends it. */
export function sessionCookie(req: IncomingMessage, token: string, path: string, maxAgeMs: number): Headers {
  const parts = [`${cookieName(req)}=${token}`, `Path=${path || '/'}`, `Max-Age=${token ? Math.floor(maxAgeMs / 1000) : 0}`, 'HttpOnly', 'SameSite=Strict'];
  return { 'set-cookie': [...parts, ...(isHttps(req) ? ['Secure'] : [])].join('; ') };
}

/**
 * Where a browser says a request came from.
 *
 * `Sec-Fetch-Site` first: a page cannot set it, and unlike comparing `Origin`
 * with `Host` it survives a proxy that rewrites the host.
 */
export function cameFrom(req: IncomingMessage): 'same' | 'other' | 'unknown' {
  const site = header(req, 'sec-fetch-site');
  if (site) return site === 'same-origin' ? 'same' : 'other';
  const origin = header(req, 'origin');
  if (!origin) return 'unknown';
  try {
    return new URL(origin).host === header(req, 'host') ? 'same' : 'other';
  } catch {
    return 'other';
  }
}

/** Read a JSON body, bounded: nothing sent here has a reason to be large. */
export async function readJson(req: IncomingMessage, limit = 4096): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const part = Buffer.from(chunk);
    size += part.length;
    if (size > limit) throw new BadRequest('too large');
    chunks.push(part);
  }
  try {
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return typeof body === 'object' && body !== null ? Object.fromEntries(Object.entries(body)) : {};
  } catch {
    return {};
  }
}

export function requestUrl(req: IncomingMessage): URL {
  try {
    // Joined, not resolved: `//host/path` must stay a path.
    return new URL(`http://localhost${req.url ?? '/'}`);
  } catch {
    throw new BadRequest('malformed address');
  }
}
