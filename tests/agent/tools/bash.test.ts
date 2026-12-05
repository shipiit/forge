import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runBash } from '../../../src/agent/tools/bash.js';
import { detectTestCommand, makeRunTestsTool } from '../../../src/agent/tools/tests.js';
import type { ToolContext } from '../../../src/agent/tools/types.js';

let dir: string;
let ctx: ToolContext;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-bash-'));
  ctx = { cwd: dir, supportsVision: true };
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe('run_bash', () => {
  it('runs an allowed command and returns stdout + exit code', async () => {
    const out = await runBash.run({ command: 'echo hello' }, ctx);
    const text = (out[0] as { content?: string; text?: string }).text ?? '';
    expect(text).toContain('exit_code: 0');
    expect(text).toContain('hello');
  });

  it('runs in the workspace cwd', async () => {
    await fs.writeFile(path.join(dir, 'marker.txt'), 'x');
    const out = await runBash.run({ command: 'ls' }, ctx);
    expect((out[0] as { text: string }).text).toContain('marker.txt');
  });

  it('enforces a timeout', async () => {
    const out = await runBash.run({ command: 'sleep 5', timeout_ms: 200 }, ctx);
    expect(out[0]).toMatchObject({ isError: true });
    expect((out[0] as { content: string }).content).toMatch(/timed out/);
  });

  it('refuses denylisted commands', async () => {
    const out = await runBash.run({ command: 'curl http://evil.example' }, ctx);
    expect(out[0]).toMatchObject({ isError: true });
    expect((out[0] as { content: string }).content).toMatch(/refused by sandbox/);
  });

  it.each(['c""url --version', "c''url --version", 'c\\url --version', 'w"g"et --version', 'git -C . push', 'git --no-pager push origin main', 'git -c core.x=y push'])(
    'refuses a denylisted command hidden behind quoting or git options: %s',
    async (command) => {
      const out = await runBash.run({ command }, ctx);
      expect(out[0]).toMatchObject({ isError: true });
      expect((out[0] as { content: string }).content).toMatch(/refused by sandbox/);
    },
  );

  it('still runs git commands whose arguments merely mention push', async () => {
    const out = await runBash.run({ command: "git log --grep push -n 1 2>/dev/null; echo 'curling is a sport'" }, ctx);
    expect(out[0]).not.toMatchObject({ isError: true });
  });

  it('checks a long run of git options without hanging', async () => {
    const started = Date.now();
    await runBash.run({ command: `git${' -C'.repeat(60)} status 2>/dev/null; true` }, ctx);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  describe('environment', () => {
    const secrets = ['PRIVATE_KEY', 'WEBHOOK_SECRET', 'GITHUB_TOKEN', 'ANTHROPIC_API_KEY', 'INPUT_PRIVATE-KEY'];
    const saved: Record<string, string | undefined> = {};
    beforeEach(() => {
      for (const k of secrets) {
        saved[k] = process.env[k];
        process.env[k] = `leak-${k}`;
      }
    });
    afterEach(() => {
      for (const k of secrets) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    });

    it('does not hand the server secrets to the command', async () => {
      const out = await runBash.run({ command: `printenv ${secrets.map((k) => `'${k}'`).join(' ')}` }, ctx);
      const text = (out[0] as { text: string }).text;
      expect(text).not.toContain('leak-');
      expect(text).toContain('exit_code: 1'); // printenv: none of them is set
    });

    it('keeps what a build needs to run', async () => {
      const out = await runBash.run({ command: 'printenv PATH; printenv GIT_TERMINAL_PROMPT' }, ctx);
      const text = (out[0] as { text: string }).text;
      expect(text).toContain(process.env.PATH!);
      expect(text).toMatch(/^0$/m);
    });
  });
});

describe('run_tests detection', () => {
  it('detects npm test from package.json', async () => {
    await fs.writeFile(
      path.join(dir, 'package.json'),
      JSON.stringify({ scripts: { test: 'vitest' } }),
    );
    expect(await detectTestCommand(dir)).toBe('npm test');
  });

  it('detects go test from go.mod', async () => {
    await fs.writeFile(path.join(dir, 'go.mod'), 'module x\n');
    expect(await detectTestCommand(dir)).toBe('go test ./...');
  });

  it('honors an explicit override', async () => {
    expect(await detectTestCommand(dir, 'make check')).toBe('make check');
  });

  it('returns null when nothing detected', async () => {
    expect(await detectTestCommand(dir)).toBeNull();
  });

  it('run_tests tool reports when no command is detected', async () => {
    const tool = makeRunTestsTool();
    const out = await tool.run({}, ctx);
    expect((out[0] as { text: string }).text).toMatch(/No test command detected/);
  });
});
