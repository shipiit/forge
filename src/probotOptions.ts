import { ProbotOctokit, type run } from 'probot';
import { resolveHost } from './github/host.js';

/** The environment Probot reads. It calls the Enterprise host `GHE_HOST`, and without it talks to github.com. */
export function probotEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const { host, isEnterprise } = resolveHost(env);
  return isEnterprise && !env.GHE_HOST ? { ...env, GHE_HOST: host } : env;
}

interface Defaultable {
  defaults(options: { baseUrl: string }): unknown;
}
const canDefault = (v: unknown): v is Defaultable => typeof v === 'function' && 'defaults' in v && typeof v.defaults === 'function';

/**
 * Probot gives the code that mints access tokens a client of its own, and leaves
 * the host out of it. Asking for a token by hand, as every clone does, would go
 * to github.com whatever server the App is installed on.
 */
const AppOctokit = ProbotOctokit.defaults((options: { baseUrl?: string; auth?: { request?: unknown } }) => {
  const { baseUrl, auth } = options;
  if (!baseUrl || !auth || !canDefault(auth.request)) return options;
  return { ...options, auth: { ...auth, request: auth.request.defaults({ baseUrl }) } };
});

/** What to start Probot with. */
export function probotOptions(): NonNullable<Parameters<typeof run>[1]> {
  return {
    // Probot loads .env inside `run`, so this must be read then and not before.
    get env() {
      return probotEnv();
    },
    Octokit: AppOctokit,
  };
}
