import type { DatabaseSync } from 'node:sqlite';

export interface ApiOptions {
  /**
   * Directory holding the built dashboard, if it was bundled.
   *
   * When present the agent serves the page as well as the data, so a
   * self-hosted deployment needs no CORS origin and no API base URL.
   */
  uiDir?: string;
  db: DatabaseSync;
  artifactDir: string;
  /**
   * Shared secret. Required, not optional.
   *
   * Every route returns repository names, actor logins, PR numbers and error
   * strings. There is no deployment where serving that unauthenticated is the
   * right default, so the type does not allow it — the standalone server
   * generates one when the operator has not set one.
   */
  token: string;
  /**
   * Origin allowed to read this API from a browser.
   *
   * The dashboard can be served from a different host than the agent, so a
   * deployed site needs this. Unset means same-origin only, which is what the
   * Vite dev proxy and the App's own /usage mount both are.
   */
  origin?: string;
  /**
   * Where this is mounted. Express strips the mount path before the handler
   * sees it, so neither the signpost page nor the cookie could work it out.
   */
  mountPath?: string;
  now?: () => number;
  /** Where the detail of a failure goes; whoever asked is only told that there was one. */
  log?: (msg: string) => void;
}

export const cookiePath = (opts: ApiOptions): string => opts.mountPath || '/';
