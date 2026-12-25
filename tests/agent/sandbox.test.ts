import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execa } from 'execa';
import { runCommand } from '../../src/agent/tools/bash.js';
import { bwrapArgs, closeToOthers, detectBackend, isIsolating, sandboxEnv, sandboxHome, sandboxMode, seatbeltProfile, toolDirs } from '../../src/agent/sandbox.js';
import type { ContentPart } from '../../src/providers/types.js';

let root: string;
let ws: string;
const text = (parts: ContentPart[]): string =>
  parts.map((p) => (p.type === 'text' ? p.text : p.type === 'tool_result' ? p.content : '')).join('\n');
const run = async (command: string, opts = {}) => text(await runCommand(command, { cwd: ws, supportsVision: false }, opts));

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'forge-sbx-')));
  // A checkout sits directly in the temp directory, so its parent is one anybody can enter.
  await fs.chmod(root, 0o755);
  ws = path.join(root, 'ws');
  await fs.mkdir(ws);
});
afterEach(async () => {
  delete process.env.FORGE_SANDBOX;
  delete process.env.FORGE_SANDBOX_ENV;
  delete process.env.PROBE_API_KEY;
  await fs.rm(root, { recursive: true, force: true });
});

describe('sandboxEnv', () => {
  const env = {
    PATH: '/usr/bin',
    LANG: 'en_US.UTF-8',
    CI: 'true',
    ANTHROPIC_API_KEY: 'k',
    PRIVATE_KEY: 'k',
    WEBHOOK_SECRET: 'k',
    GITHUB_TOKEN: 'k',
    ACTIONS_RUNTIME_TOKEN: 'k',
    INPUT_ANTHROPIC_API_KEY: 'k',
    NODE_ENV: 'production',
    NODE_OPTIONS: '--require ./x.js',
    DATABASE_URL: 'postgres://localhost/test',
    HOME: '/root',
  };

  it('passes only what a build needs', () => {
    expect(sandboxEnv('/h', env)).toEqual({
      PATH: '/usr/bin',
      LANG: 'en_US.UTF-8',
      CI: 'true',
      HOME: '/h',
      TMPDIR: '/h/tmp',
      GIT_TERMINAL_PROMPT: '0',
    });
  });

  it('lets an operator name more, but never a credential of Forge itself', () => {
    const out = sandboxEnv('/h', { ...env, FORGE_SANDBOX_ENV: 'DATABASE_URL, ANTHROPIC_API_KEY,PRIVATE_KEY MISSING' });
    expect(out.DATABASE_URL).toBe('postgres://localhost/test');
    expect(out).not.toHaveProperty('ANTHROPIC_API_KEY');
    expect(out).not.toHaveProperty('PRIVATE_KEY');
    expect(out).not.toHaveProperty('MISSING');
  });
});

describe('sandboxMode', () => {
  it.each([
    [undefined, 'auto'],
    ['', 'auto'],
    ['nonsense', 'auto'],
    ['off', 'off'],
    ['REQUIRED', 'required'],
  ])('reads %s as %s', (value, mode) => {
    expect(sandboxMode(value === undefined ? {} : { FORGE_SANDBOX: value })).toBe(mode);
  });
});

describe('a command the agent runs', () => {
  it('cannot see a credential in its environment', async () => {
    process.env.PROBE_API_KEY = 'super-secret-value';
    const out = await run('env; echo "[$PROBE_API_KEY]"');
    expect(out).toContain('[]');
    expect(out).not.toContain('super-secret-value');
  });

  it('gets a home of its own, kept between commands', async () => {
    await run('echo cached > "$HOME/cache"');
    expect(await run('cat "$HOME/cache"; echo "$HOME"')).toContain('cached');
    expect(await run('echo "$HOME"')).not.toContain(os.homedir() + '\n');
    expect(await sandboxHome(ws)).toBe(await sandboxHome(ws));
  });

  it('is refused when isolation is required and there is none', async () => {
    process.env.FORGE_SANDBOX = 'required';
    const parts = await runCommand('echo ran', { cwd: ws, supportsVision: false }, { backend: 'none' });
    expect(parts[0]).toMatchObject({ isError: true });
    expect(text(parts)).toMatch(/FORGE_SANDBOX=required/);
    expect(text(parts)).not.toContain('exit_code');
  });
});

const backend = await detectBackend();

describe.skipIf(backend === 'none')(`isolation (${backend})`, () => {
  let server: Server;
  let port: number;
  beforeEach(async () => {
    server = createServer((_q, r) => r.end('REACHED'));
    await new Promise<void>((done) => server.listen(0, '0.0.0.0', done));
    const at = server.address();
    port = typeof at === 'object' && at ? at.port : 0;
  });
  afterEach(() => new Promise<void>((done) => void server.close(() => done())));

  const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && !i.internal && i.family === 'IPv4')?.address;
  const get = (host: string) =>
    `node -e "fetch('http://${host}:${port}').then(r=>r.text()).then(console.log,e=>console.log('BLOCKED',e.cause&&e.cause.code))"`;

  it.skipIf(!isIsolating(backend))('blocks the network, whatever program asks', async () => {
    // 192.0.2.0/24 is reserved for documentation: nothing answers there, so an
    // open network hangs and only a closed one is refused at once.
    const started = Date.now();
    const out = await run(`node -e "fetch('http://192.0.2.1').catch(e=>console.log('BLOCKED',e.cause.code))"`, { timeoutMs: 3000 });
    expect(out).toMatch(/BLOCKED (EPERM|ENETUNREACH)/);
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it.skipIf(!isIsolating(backend))('blocks name lookups, which can carry data out by themselves', async () => {
    const out = await run(`node -e "require('dns').lookup('example.com',e=>console.log(e?'NO_DNS':'RESOLVED'))"`);
    expect(out).toContain('NO_DNS');
  });

  it.skipIf(!lan)('allows the network when the step needs it', async () => {
    expect(await run(get(lan ?? ''), { network: true })).toContain('REACHED');
  });

  it('lets a test suite talk to its own local server', async () => {
    const script = `const s=require('http').createServer((q,r)=>r.end('LOCAL_OK')).listen(0,()=>fetch('http://127.0.0.1:'+s.address().port).then(r=>r.text()).then(t=>{console.log(t);s.close()}))`;
    await fs.writeFile(path.join(ws, 's.cjs'), script);
    expect(await run('node s.cjs')).toContain('LOCAL_OK');
  });

  it('can write in the workspace and nowhere beside it', async () => {
    const out = await run(`echo a > in.txt && cat in.txt; echo b > '${root}/out.txt'; echo done`);
    expect(out).toContain('done');
    expect(await fs.readFile(path.join(ws, 'in.txt'), 'utf8')).toBe('a\n');
    await expect(fs.stat(path.join(root, 'out.txt'))).rejects.toThrow();
  });

  it("cannot read the operator's home directory", async () => {
    const mark = path.join(os.homedir(), `.forge-sandbox-probe-${process.pid}`);
    await fs.writeFile(mark, 'HOME_SECRET');
    try {
      expect(await run(`cat '${mark}'; echo done`)).not.toContain('HOME_SECRET');
    } finally {
      await fs.rm(mark);
    }
  });

  it("cannot read the environment of the operator's processes", async () => {
    const mark = 'zebra-in-another-process';
    const other = execa(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { env: { MADE_UP: mark }, reject: false });
    const linux = `cat /proc/${other.pid}/environ`;
    const mac = `python3 -c "import ctypes;b=ctypes.create_string_buffer(262144);n=ctypes.c_size_t(262144);ctypes.CDLL(None).sysctl((ctypes.c_int*3)(1,49,${other.pid}),3,b,ctypes.byref(n),None,0);print(b.raw.replace(bytes(1),b' ').decode('latin1'))"`;
    const read = process.platform === 'darwin' ? mac : linux;
    try {
      expect((await execa('/bin/sh', ['-c', read])).stdout).toContain(mark);
      expect(await run(`${read}; echo done`)).not.toContain(mark);
    } finally {
      other.kill();
    }
  });

  it('can use git but cannot change its configuration or plant a hook', async () => {
    await execa('git', ['init', '-q'], { cwd: ws });
    const out = await run('git status --short; echo "status:$?"; git config core.hooksPath x; echo x > .git/hooks/pre-commit; echo done');
    expect(out).toContain('status:0');
    expect(out).toContain('done');
    expect(await fs.readFile(path.join(ws, '.git', 'config'), 'utf8')).not.toContain('hooksPath');
    await expect(fs.stat(path.join(ws, '.git', 'hooks', 'pre-commit'))).rejects.toThrow();
  });
});

describe.skipIf(backend !== 'setuid')('root that may not change user', () => {
  it('is not taken for a sandbox, or every command would fail', async () => {
    const script = "import('./src/agent/sandbox.ts').then(async (m) => console.log(await m.detectBackend()))";
    const drop = ['--bounding-set=-setuid,-setgid,-chown', '--inh-caps=-setuid,-setgid,-chown'];
    const { stdout } = await execa('setpriv', [...drop, process.execPath, '--import', 'tsx', '-e', script], { env: { PATH: '/usr/bin:/bin' }, extendEnv: false });
    expect(stdout).toBe('none');
  });
});

describe.skipIf(backend !== 'setuid')('running as another user', () => {
  it('drops every group, so a mounted docker socket stays closed', async () => {
    expect(await run('id -u; id -g; id -G')).toBe('exit_code: 0\n65534\n65534\n65534');
  });

  it("cannot read Forge's own process, where the credentials are", async () => {
    const out = await run(`cat /proc/${process.pid}/environ; echo "read:$?"; kill -9 ${process.pid}; echo "kill:$?"`);
    expect(out).toMatch(/read:1/);
    expect(out).toMatch(/kill:1/);
  });
});

describe('closeToOthers', () => {
  it('shuts a folder to other users and leaves its owner and group alone', async () => {
    await fs.chmod(ws, 0o755);
    await closeToOthers([ws, undefined, '', path.join(root, 'missing')]);
    expect((await fs.stat(ws)).mode & 0o777).toBe(0o750);
  });

  it.skipIf(backend !== 'setuid')("so a command cannot read the token a checkout step left in the job's workspace", async () => {
    const job = path.join(root, 'job');
    await fs.mkdir(job);
    await fs.writeFile(path.join(job, 'config'), 'JOB_TOKEN');
    expect(await run(`cat ${job}/config`)).toContain('JOB_TOKEN');
    await closeToOthers([job]);
    expect(await run(`cat ${job}/config`)).not.toContain('JOB_TOKEN');
  });
});

describe('the bubblewrap command line', () => {
  const args = bwrapArgs('npm test', { cwd: '/tmp/ws', home: '/tmp/home', network: false, hasGit: true, path: '/usr/bin:/srv/tools/bin:/app/node_modules/.bin' });
  const pair = (flag: string, a: string, b: string) => args.some((x, i) => x === flag && args[i + 1] === a && args[i + 2] === b);

  it('shares nothing, and binds only system directories, the workspace and a home', () => {
    expect(args).toContain('--unshare-all');
    expect(args).toContain('--die-with-parent');
    expect(args).not.toContain('--share-net');
    expect(pair('--bind', '/tmp/ws', '/tmp/ws')).toBe(true);
    expect(pair('--bind', '/tmp/home', '/tmp/home')).toBe(true);
    expect(pair('--ro-bind-try', '/srv/tools', '/srv/tools')).toBe(true);
    expect(args).not.toContain('/');
    expect(args.join(' ')).not.toContain('/app');
    expect(args.slice(-3)).toEqual(['/bin/sh', '-c', 'npm test']);
  });

  it('mounts .git read-only after the workspace, so the later mount wins', () => {
    expect(pair('--ro-bind', '/tmp/ws/.git', '/tmp/ws/.git')).toBe(true);
    expect(args.indexOf('/tmp/ws/.git')).toBeGreaterThan(args.indexOf('/tmp/ws'));
    expect(args.indexOf('--tmpfs')).toBeLessThan(args.indexOf('/tmp/ws'));
  });

  it('shares the network only when asked', () => {
    expect(bwrapArgs('x', { cwd: '/w', home: '/h', network: true, hasGit: false, path: '' })).toContain('--share-net');
  });
});

describe('toolDirs', () => {
  it('exposes a tool with its prefix, but never a home directory or a dot-directory in it', () => {
    const p = ['/usr/bin', '/home/u/.nvm/versions/node/v22/bin', '/home/u/.cargo/bin', '/home/u/bin', '/srv/sdk/tools', 'relative/bin', '/app/node_modules/.bin', '/bin', ''].join(':');
    expect(toolDirs(p, '/home/u')).toEqual(['/home/u/.nvm/versions/node/v22', '/home/u/.cargo/bin', '/home/u/bin', '/srv/sdk/tools']);
  });
});

describe('the seatbelt profile', () => {
  it('escapes paths, so a directory name cannot add a rule', () => {
    const p = seatbeltProfile({ cwd: '/tmp/a") (allow default) ("', home: '/tmp/h', network: false, hasGit: false, path: '' });
    expect(p).toContain('/tmp/a\\") (allow default) (\\"');
    expect(p).toContain('(deny network*)');
  });
});
