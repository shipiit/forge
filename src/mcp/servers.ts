import { load } from 'js-yaml';
import { globToRegExp } from '../agent/tools/security.js';
import { isCredentialName } from '../util/resilience.js';

/**
 * The MCP servers this installation knows.
 *
 * Only whoever runs Forge defines them, in the environment or in the workflow
 * file. A repository picks from them by name: letting it name an address would
 * let a pull request point Forge, and its credentials, anywhere.
 */
export interface McpServer {
  name: string;
  url: string;
  headers: Record<string, string>;
  /** The tools a model may use, by their exact names. */
  tools: string[];
  /** `owner/repo` globs that may use it. Absent in a workflow, which has one repository. */
  repos?: string[];
}

export interface McpSetup {
  servers: McpServer[];
  problems: string[];
}

const NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const OURS = /^(mcp-|content-|accept$|host$|connection$|transfer-encoding$)/i;
/** Headers whose value is a credential by nature. */
const SECRET_HEADER = /auth|token|key|secret|cookie|password/i;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : []);

/** Fill `${NAME}` in from the environment. Credentials have to come that way, under a name Forge redacts. */
function headerValue(name: string, raw: string, env: NodeJS.ProcessEnv): string {
  const variables = [...raw.matchAll(/\$\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1] ?? '');
  if (variables.length === 0 && SECRET_HEADER.test(name)) throw new Error(`put the value of ${name} in an environment variable and write \${ITS_NAME} here`);
  for (const v of variables) {
    if (!isCredentialName(v)) throw new Error(`\${${v}} needs a name Forge knows to redact, such as ${v}_TOKEN`);
    if (!env[v]) throw new Error(`${v} is not set`);
  }
  return raw.replace(/\$\{([A-Za-z0-9_]+)\}/g, (_all, v: string) => env[v] ?? '');
}

function readServer(name: string, raw: unknown, env: NodeJS.ProcessEnv, shared: boolean): McpServer {
  if (!NAME.test(name)) throw new Error('a name is lower-case letters, digits, - and _');
  if (!isRecord(raw)) throw new Error('it needs url and tools');
  if (typeof raw.url !== 'string' || !URL.canParse(raw.url)) throw new Error('it needs a url');
  const url = new URL(raw.url);
  if (url.username || url.password) throw new Error('credentials do not belong in the address; use headers');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.has(url.hostname))) throw new Error('it has to use https');
  const tools = strings(raw.tools);
  if (tools.length === 0 || tools.includes('*')) throw new Error('list the tools a model may use, by name');
  const repos = strings(raw.repos);
  if (shared && repos.length === 0) throw new Error('list the repos that may use it, such as my-org/*');
  const headers: Record<string, string> = {};
  for (const [header, value] of Object.entries(isRecord(raw.headers) ? raw.headers : {})) {
    if (OURS.test(header)) throw new Error(`the ${header} header is set by the protocol`);
    headers[header] = headerValue(header, String(value), env);
  }
  return { name, url: url.href, headers, tools, ...(repos.length ? { repos } : {}) };
}

/** Read the definitions, as JSON or YAML. `shared` is set where many repositories could use them. */
export function parseMcpServers(raw: string | undefined, opts: { env?: NodeJS.ProcessEnv; shared: boolean }): McpSetup {
  if (!raw?.trim()) return { servers: [], problems: [] };
  let parsed: unknown;
  try {
    parsed = load(raw);
  } catch {
    return { servers: [], problems: ['MCP servers: the definition is not valid JSON or YAML'] };
  }
  if (!isRecord(parsed)) return { servers: [], problems: ['MCP servers: the definition is not a mapping of names to servers'] };
  const setup: McpSetup = { servers: [], problems: [] };
  for (const [name, server] of Object.entries(parsed)) {
    try {
      setup.servers.push(readServer(name, server, opts.env ?? process.env, opts.shared));
    } catch (err) {
      setup.problems.push(`MCP server "${name}": ${err instanceof Error ? err.message : 'cannot be read'}`);
    }
  }
  return setup;
}

/** Those a repository asks for and may use. */
export function serversFor(servers: McpServer[], wanted: string[], repo: string, log: (msg: string) => void): McpServer[] {
  return [...new Set(wanted.map((w) => w.trim().toLowerCase()))].flatMap((name) => {
    const server = servers.find((s) => s.name === name);
    if (server && (!server.repos || server.repos.some((g) => globToRegExp(g.toLowerCase()).test(repo.toLowerCase())))) return [server];
    // The same words either way: whether it exists is not this repository's business.
    log(`MCP server "${name}" is not available to ${repo}`);
    return [];
  });
}
