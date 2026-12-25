import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { isRecord, type Json } from '../../mcp/http.js';
import { redactSecrets } from '../../util/resilience.js';
import { declined } from '../anthropic.js';
import { timeoutMs } from '../openai.js';
import type { ChatResult, ContentPart, Msg } from '../types.js';
import type { Launch } from './launch.js';
import { TOOL_PREFIX } from './launch.js';
import { Reply } from './reply.js';
import { tellStory, toAnswers, toSaid } from './story.js';
import type { ToolServer } from './toolServer.js';

/** Sessions still running, so none outlives Forge. */
const running = new Set<ChildProcessWithoutNullStreams>();
process.on('exit', () => running.forEach((child) => child.kill('SIGKILL')));

const SIGN_IN =
  'Claude Code could not sign in. Make a token with `claude setup-token` in your own terminal and set it as CLAUDE_CODE_OAUTH_TOKEN.';

/** One conversation with the `claude` program: each turn sends what is new and reads up to where Claude stops or wants tools. */
export class Session {
  private child: ChildProcessWithoutNullStreams;
  private reply = new Reply();
  private waiting: string[] = [];
  private settle: { resolve(r: ChatResult): void; reject(e: Error): void } | undefined;
  private silence: NodeJS.Timeout | undefined;
  private unread = '';
  private printed = '';
  private started = false;
  private open = true;

  constructor(
    program: string,
    launch: Launch,
    private server: ToolServer,
    private model: string,
    private env: NodeJS.ProcessEnv,
  ) {
    this.child = spawn(program, launch.args, { cwd: launch.cwd, env: launch.env, stdio: 'pipe' });
    running.add(this.child);
    this.child.stdout.setEncoding('utf8').on('data', (d: string) => this.read(d));
    this.child.stderr.setEncoding('utf8').on('data', (d: string) => { this.printed = (this.printed + d).slice(-2000); });
    // Writing to a program that has stopped is reported here; its exit says why.
    this.child.stdin.on('error', () => {});
    this.child.on('error', (err) => this.fail(`Claude Code could not be started: ${err.message}`));
    this.child.on('close', (code, signal) => {
      running.delete(this.child);
      this.fail(`Claude Code stopped (${signal ?? `exit ${code}`})${this.printed.trim() ? `: ${this.printed.trim()}` : ''}`);
      launch.cleanUp().catch(() => {});
    });
  }

  get isOpen(): boolean {
    return this.open;
  }

  turn(messages: Msg[]): Promise<ChatResult> {
    const latest: ContentPart[] = messages.at(-1)?.content ?? [];
    return new Promise((resolve, reject) => {
      this.settle = { resolve, reject };
      this.reply = new Reply();
      this.heard();
      if (this.waiting.length > 0) {
        for (const [id, answer] of toAnswers(latest, this.waiting)) this.server.answer(id, answer);
        this.waiting = [];
        return;
      }
      const content = this.started ? toSaid(latest) : tellStory(messages);
      this.started = true;
      this.child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null })}\n`);
    });
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    clearTimeout(this.silence);
    this.server.close();
    this.child.stdin.end();
    this.child.kill();
    setTimeout(() => this.child.kill('SIGKILL'), 5000).unref();
  }

  private heard(): void {
    clearTimeout(this.silence);
    const limit = timeoutMs(this.env);
    this.silence = setTimeout(() => this.fail(`Claude Code said nothing for ${Math.round(limit / 1000)} seconds`), limit);
  }

  private fail(message: string): void {
    const settle = this.settle;
    this.settle = undefined;
    this.close();
    settle?.reject(new Error(redactSecrets(message, this.env)));
  }

  private done(stopReason: ChatResult['stopReason']): void {
    const settle = this.settle;
    this.settle = undefined;
    // Between turns it is Forge that is busy, running the tools.
    clearTimeout(this.silence);
    this.waiting = this.reply.calls.map((c) => c.id);
    settle?.resolve(this.reply.result(stopReason, (name) => this.server.ownName(name.slice(TOOL_PREFIX.length)) ?? name));
  }

  private read(chunk: string): void {
    if (this.settle) this.heard();
    const lines = (this.unread + chunk).split('\n');
    this.unread = lines.pop() ?? '';
    for (const line of lines) {
      if (!this.open) return;
      if (line.trim()) this.event(line);
    }
  }

  private event(line: string): void {
    let e: unknown;
    try {
      e = JSON.parse(line);
    } catch {
      return;
    }
    if (!isRecord(e) || (e.parent_tool_use_id ?? null) !== null) return;
    if (e.type === 'system' && e.subtype === 'init') return this.checkSetup(e);
    if (e.type === 'result') return this.finish(e);
    this.reply.add(e);
    if (this.reply.wantsTools) this.done('tool_use');
  }

  /** Anything beyond Forge's own tools could act on what a stranger wrote in a pull request, so it ends the session. */
  private checkSetup(init: Json): void {
    const names = (v: unknown) => (Array.isArray(v) ? v.map((x: unknown) => (isRecord(x) ? `${x.name} (${x.status})` : String(x))).sort() : []);
    const tools = names(init.tools).join(', ');
    const servers = names(init.mcp_servers).join(', ');
    if (tools === this.server.names.map((n) => TOOL_PREFIX + n).sort().join(', ') && servers === 'forge (connected)') return;
    this.fail(`Claude Code started with tools or servers other than the ones Forge gave it. Tools: ${tools || 'none'}. Servers: ${servers || 'none'}.`);
  }

  private finish(e: Json): void {
    if (e.is_error === true) {
      const said = typeof e.result === 'string' ? e.result : 'it gave no reason';
      return this.fail(this.reply.error === 'authentication_failed' ? `${SIGN_IN} It said: ${said}` : `Claude Code could not answer: ${said}`);
    }
    if (this.reply.stop === 'refusal') return this.fail(declined(this.model, undefined));
    this.done(this.reply.stop === 'max_tokens' ? 'max_tokens' : 'end');
  }
}
