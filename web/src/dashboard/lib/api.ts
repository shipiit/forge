import { basePath, tokenFromHash } from './address';
import type { Query } from './filters';

/**
 * Talking to the agent.
 *
 * Served by the agent itself, the page and its data share an origin, and the
 * session is a cookie that no script can read, this one included. Two things
 * still need a token in the page: the shared token of a server without
 * accounts, and the copy of this page on our site, which talks to somebody
 * else's agent. That token lasts as long as the tab.
 */

const SERVER = 'forge.usage.api';
const TOKEN = 'forge.token';

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const stamped = document.querySelector<HTMLMetaElement>('meta[name="forge-base"]')?.content;
/** Null on our own site, where nothing is known about the reader's agent. */
export const servedAt: string | null = import.meta.env.DEV ? '/usage-api' : stamped === undefined ? null : basePath(stamped);
export const isRemote = servedAt === null;

export const assetUrl = (file: string): string => `${isRemote ? import.meta.env.BASE_URL.replace(/\/$/, '') : import.meta.env.DEV ? '' : servedAt}/${file}`;

export const serverUrl = (): string => servedAt ?? localStorage.getItem(SERVER) ?? '';
export const saveServerUrl = (url: string): void => localStorage.setItem(SERVER, url.trim().replace(/\/+$/, ''));

export const saveToken = (token: string): void => sessionStorage.setItem(TOKEN, token);
export const forgetToken = (): void => sessionStorage.removeItem(TOKEN);

/** Once, before the first request. */
export function start(): void {
  // An earlier version kept sessions where any script could read them.
  localStorage.removeItem('forge.usage.token');
  localStorage.removeItem('forge.usage.user');
  const token = tokenFromHash(location.hash);
  if (!token) return;
  saveToken(token);
  history.replaceState(history.state, '', location.pathname + location.search);
}

/** Called when the server no longer knows who this is. */
let onSignedOut = (): void => {};
export const whenSignedOut = (fn: () => void): void => {
  onSignedOut = fn;
};

export interface RequestOptions {
  query?: Query;
  body?: unknown;
  signal?: AbortSignal;
  /** A refresh on a timer, which is not somebody using the page. */
  background?: boolean;
}

async function send(path: string, { query, body, signal, background }: RequestOptions = {}): Promise<Response> {
  const params = new URLSearchParams(Object.entries(query ?? {}).map(([k, v]) => [k, String(v)])).toString();
  const token = sessionStorage.getItem(TOKEN);
  let res: Response;
  try {
    res = await fetch(`${serverUrl()}/api/${path}${params ? `?${params}` : ''}`, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'same-origin',
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(background ? { 'x-forge-background': '1' } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(signal ? { signal } : {}),
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ApiError('The server cannot be reached.', 0);
  }
  if (res.ok) return res;
  const problem: unknown = await res.json().catch(() => undefined);
  const message = typeof problem === 'object' && problem !== null && 'error' in problem ? String(problem.error) : `The server answered ${res.status}.`;
  if (res.status === 401 && path !== 'login') onSignedOut();
  if (message === 'no such route') throw new ApiError('This agent is older than the dashboard. Update it to see this.', 404);
  throw new ApiError(message, res.status);
}

/** The shape is the server's to keep; both ship together. */
export async function call<T>(path: string, options?: RequestOptions): Promise<T> {
  const data: T = await (await send(path, options)).json();
  return data;
}

export const callText = async (path: string, options?: RequestOptions): Promise<string> => (await send(path, options)).text();

/** Fetched and then saved, because a link could only carry the credential in its address. */
export async function download(path: string, name: string, query?: Query): Promise<void> {
  const url = URL.createObjectURL(await (await send(path, query ? { query } : {})).blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export interface Who {
  /** Undefined for the shared token, which is not a person. */
  username?: string;
}

/** Whether somebody is signed in, and whether there are accounts to sign in to. */
export async function whoAmI(): Promise<{ who?: Who; accounts: boolean }> {
  if (isRemote && !serverUrl()) return { accounts: false };
  const { accounts } = await call<{ accounts: boolean }>('auth');
  try {
    const me = await call<{ username: string | null }>('me');
    return { accounts, who: me.username ? { username: me.username } : {} };
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return { accounts };
    throw err;
  }
}

export async function signIn(username: string, password: string): Promise<void> {
  forgetToken();
  const { token } = await call<{ token?: string }>('login', { body: { username, password, cookie: !isRemote } });
  if (token) saveToken(token);
}

export async function signInWithToken(token: string): Promise<void> {
  saveToken(token.trim());
  try {
    await call('me');
  } catch (err) {
    forgetToken();
    throw err instanceof ApiError && err.status === 401 ? new ApiError('That token is not the one this server uses.', 401) : err;
  }
}

export async function signOut(): Promise<void> {
  try {
    await call('logout', { body: {} });
  } finally {
    forgetToken();
  }
}

export const messageOf = (err: unknown): string => (err instanceof Error ? err.message : 'Something went wrong.');
