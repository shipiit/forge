import { alwaysThinks, latestClaude, parseEffort, ROOM_TO_THINK, type Effort } from '../claudeModels.js';
import { clampMaxTokens } from '../limits.js';
import type { ChatRequest, ChatResult, LLMClient, ProviderId } from '../types.js';
import { prepare } from './launch.js';
import { findClaude } from './program.js';
import { Session } from './session.js';
import { startToolServer } from './toolServer.js';

/**
 * Claude through the installed Claude Code program, signed in with its token.
 *
 * A Claude subscription may be used through Claude Code itself and not by
 * another program calling the API with its token. So Forge starts the real
 * program and never sends the token anywhere. Claude Code holds the
 * conversation; Forge's loop still decides on, runs and limits every tool.
 */
export class ClaudeCodeAdapter implements LLMClient {
  readonly id: ProviderId = 'claude-code';
  readonly supportsVision = true;
  readonly model: string;
  private env: NodeJS.ProcessEnv;
  private program: string;
  private effort: Effort | undefined;
  private sessions = new WeakMap<AbortSignal, Session>();

  constructor(opts: { model?: string; env?: NodeJS.ProcessEnv } = {}) {
    this.env = opts.env ?? process.env;
    this.model = latestClaude(opts.model || this.env.FORGE_CLAUDE_CODE_MODEL || 'opus');
    this.effort = parseEffort(this.env.FORGE_EFFORT);
    const { file, problem } = findClaude(this.env);
    if (!file) throw new Error(problem);
    this.program = file;
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    const conversation = req.signal;
    const current = conversation && this.sessions.get(conversation);
    if (current?.isOpen) return current.turn(req.messages);

    const session = await this.start(req);
    if (!conversation) return session.turn(req.messages).finally(() => session.close());
    this.sessions.set(conversation, session);
    conversation.addEventListener('abort', () => session.close(), { once: true });
    return session.turn(req.messages);
  }

  private async start(req: ChatRequest): Promise<Session> {
    const server = await startToolServer(req.tools);
    try {
      const maxTokens = clampMaxTokens(this.model, req.maxTokens + (alwaysThinks(this.model) ? ROOM_TO_THINK : 0));
      const launch = await prepare({ system: req.system, model: this.model, effort: this.effort, maxTokens, server, env: this.env });
      return new Session(this.program, launch, server, this.model, this.env);
    } catch (err) {
      server.close();
      throw err;
    }
  }
}
