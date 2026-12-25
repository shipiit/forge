import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Effort } from '../claudeModels.js';
import { timeoutMs } from '../openai.js';
import type { ToolServer } from './toolServer.js';

export const TOOL_PREFIX = 'mcp__forge__';

/** What Claude Code needs from this process besides its token. No other credential is on the list. */
const PASSED_ON = ['PATH', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE'];

/** Longer than any run: a call waits for as long as the tool takes. */
const TOOL_TIMEOUT_MS = 6 * 3_600_000;

export interface Launch {
  args: string[];
  cwd: string;
  env: Record<string, string>;
  cleanUp(): Promise<void>;
}

/**
 * Everything one session starts with, in a folder of its own.
 *
 * The work it does includes text from strangers' pull requests, so it gets an
 * empty folder and empty settings: no CLAUDE.md, hook, plugin or server from
 * the repository or from the home folder, no tool of its own, and Forge's
 * tools as the only ones it may call.
 */
export async function prepare(opts: {
  system: string;
  model: string;
  effort: Effort | undefined;
  maxTokens: number;
  server: ToolServer;
  env: NodeJS.ProcessEnv;
}): Promise<Launch> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'forge-claude-'));
  const at = (name: string) => path.join(dir, name);
  await Promise.all([mkdir(at('work')), mkdir(at('home'))]);
  const mcp = { mcpServers: { forge: { type: 'http', url: opts.server.url, headers: opts.server.headers, alwaysLoad: true, timeout: TOOL_TIMEOUT_MS } } };
  await Promise.all([
    writeFile(at('mcp.json'), JSON.stringify(mcp), { mode: 0o600 }),
    writeFile(at('system.txt'), `${opts.system}\n\nYour tools are listed as ${TOOL_PREFIX}<name>. These instructions call each one by <name>.`, { mode: 0o600 }),
  ]);

  const env: Record<string, string> = {};
  for (const name of [...PASSED_ON, 'CLAUDE_CODE_OAUTH_TOKEN']) {
    const value = opts.env[name];
    if (value) env[name] = value;
  }
  // The tools are on this machine, whatever proxy the rest goes through.
  const direct = [opts.env.NO_PROXY ?? opts.env.no_proxy, '127.0.0.1'].filter(Boolean).join(',');

  return {
    args: [
      '-p',
      ...['--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages'],
      ...['--restricted', '--tools', '', '--strict-mcp-config', '--mcp-config', at('mcp.json')],
      ...['--allowedTools', `${TOOL_PREFIX}*`, '--permission-mode', 'dontAsk'],
      ...['--disable-slash-commands', '--no-session-persistence'],
      ...['--system-prompt-file', at('system.txt'), '--model', opts.model],
      ...(opts.effort ? ['--effort', opts.effort] : []),
    ],
    cwd: at('work'),
    env: {
      ...env,
      NO_PROXY: direct,
      no_proxy: direct,
      HOME: at('home'),
      TMPDIR: at('home'),
      CLAUDE_CONFIG_DIR: at('home'),
      CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(opts.maxTokens),
      API_TIMEOUT_MS: String(timeoutMs(opts.env)),
      // Wait for the tools, and show them all from the start.
      MCP_CONNECTION_NONBLOCKING: '0',
      ENABLE_TOOL_SEARCH: 'false',
      CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
      // Nothing that publishes, remembers or loads anything on the side.
      ENABLE_CLAUDEAI_MCP_SERVERS: 'false',
      CLAUDE_CODE_DISABLE_ARTIFACT: '1',
      CLAUDE_CODE_DISABLE_ATTACHMENTS: '1',
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
      CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      DISABLE_AUTOUPDATER: '1',
    },
    cleanUp: () => rm(dir, { recursive: true, force: true }),
  };
}
