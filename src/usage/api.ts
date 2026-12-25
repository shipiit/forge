import type { IncomingMessage, ServerResponse } from 'node:http';
import { accountRoutes } from './accountApi.js';
import { handleLogin, identify } from './apiAuth.js';
import { cookiePath, type ApiOptions } from './apiOptions.js';
import { userCount } from './auth.js';
import { dataRoutes } from './dataRoutes.js';
import { BadRequest, isHttps, json, requestUrl, securityHeaders, SIGNPOST_POLICY, type Headers } from './http.js';
import { landing } from './landing.js';
import { hasUi, serveUi, uiRoot } from './static.js';

export { authorized, identify } from './apiAuth.js';
export type { ApiOptions } from './apiOptions.js';
export { windowFrom } from './params.js';

/**
 * The dashboard's API.
 *
 * Written against node's own http types rather than a framework so the same
 * handler serves the standalone `forge dashboard` server and mounts on the
 * App's existing Probot router.
 */

/** Only for the origin the operator named. */
function corsHeaders(origin?: string): Headers {
  if (!origin) return {};
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'authorization,content-type,x-forge-background',
    // POST as well as GET: signing in and out are POSTs, and a browser on
    // another origin will not even send the request if the preflight does not
    // list the method.
    'access-control-allow-methods': 'GET,POST,OPTIONS',
    'access-control-max-age': '600',
    vary: 'origin',
  };
}

/**
 * Serve one request. Returns false when the path is not ours, so a caller can
 * fall through to whatever else it serves.
 *
 * Never rejects. On the App this shares a process with the webhook receiver,
 * and an unhandled rejection ends the process: one malformed address from
 * anybody at all would stop every review.
 */
export async function serveUsage(opts: ApiOptions, req: IncomingMessage, res: ServerResponse, prefix = ''): Promise<boolean> {
  const headers = { ...securityHeaders(req), ...corsHeaders(opts.origin) };
  try {
    return await answer(opts, req, res, prefix, headers);
  } catch (err) {
    const refused = err instanceof BadRequest;
    if (!refused) opts.log?.(`dashboard: ${err instanceof Error ? err.message : 'request failed'}`);
    if (res.headersSent) res.end();
    else json(res, refused ? 400 : 500, { error: refused ? err.message : 'Something went wrong. The server log says what.' }, headers);
    return true;
  }
}

async function answer(opts: ApiOptions, req: IncomingMessage, res: ServerResponse, prefix: string, headers: Headers): Promise<boolean> {
  const url = requestUrl(req);
  if (prefix && !url.pathname.startsWith(prefix)) return false;
  const route = url.pathname.slice(prefix.length) || '/';
  const now = (opts.now ?? Date.now)();

  if (req.method === 'OPTIONS') {
    // The preflight must not require a credential: the browser sends it
    // without one by design.
    res.writeHead(204, headers);
    res.end();
    return true;
  }
  if (!['GET', 'HEAD', 'POST', undefined].includes(req.method)) return json(res, 405, { error: 'method not allowed' }, headers);

  // Signing in is the one route that cannot require being signed in.
  if (route === '/api/login' && req.method === 'POST') return handleLogin(opts, req, res, headers, cookiePath(opts));
  // Whether a login form is worth showing. Public on purpose: it is a boolean
  // about configuration, not data.
  if (route === '/api/auth') return json(res, 200, { accounts: userCount(opts.db) > 0 }, headers);

  // The page itself, when it was bundled. Public in the same way any
  // single-page app is: the bundle holds no data, and every request it then
  // makes for data is authenticated on its own.
  if (opts.uiDir && !route.startsWith('/api/')) {
    const root = uiRoot(opts.uiDir);
    if (await hasUi(root)) {
      if (await serveUi(root, route, res, headers, opts.mountPath ?? prefix)) return true;
      // A path that looks like a file and is not there is missing, not
      // forbidden: a 401 would send whoever is debugging a stale bundle to
      // look at authentication instead of at their deploy.
      if (/\.[a-z0-9]{1,8}$/i.test(route)) return json(res, 404, { error: 'not found' }, headers);
    }
  }

  // The signpost is public, and has to be: its entire job is to orient
  // somebody who has no credential. It contains no data.
  if (route === '/' || route === '/index.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...headers, 'content-security-policy': SIGNPOST_POLICY });
    const host = req.headers.host ? `${isHttps(req) ? 'https' : 'http'}://${escapeHtml(req.headers.host)}` : '';
    res.end(landing(`${host}${opts.mountPath ?? prefix}`));
    return true;
  }

  const who = identify(req, opts.token, opts.db, now);
  if (!who) return json(res, 401, { error: 'unauthorized' }, headers);
  if (await accountRoutes(opts, who, route, req, res, headers)) return true;
  if (await dataRoutes(opts, who, route, url, res, headers)) return true;
  return route.startsWith('/api/') ? json(res, 404, { error: 'no such route' }, headers) : false;
}

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** The Host header reaches this page as text; it must not reach it as markup. */
function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ENTITIES[c] ?? c);
}
