import { runAgent } from '../../agent/loop.js';
import { mentionSystemPrompt } from '../../agent/prompts.js';
import { buildRepoMap } from '../../agent/repomap.js';
import { applySkill, parseSkillInvocation, renderSkillList } from '../../agent/skills.js';
import { reviewToolset, selectTools } from '../../agent/tools/registry.js';
import { stripHidden, UNTRUSTED_NOTE } from '../context.js';
import { realWorkspace } from '../workspace.js';
import { skillsFor, watch, progress, pick, prompt, withLock } from './agentRun.js';
import { peopleSaid } from './comments.js';
import { DISPLAY, type HandlerDeps } from './deps.js';
import { limitsFor } from './limits.js';
import { withMcp } from './mcp.js';

const MAX_DISCUSSION = 20_000;

/** Respond to an @mention with a contextual reply (read-only). */
export function handleMention(
  deps: HandlerDeps,
  args: {
    owner: string;
    repo: string;
    issueNumber: number;
    question: string;
    defaultBranch: string;
    /** A skill chosen by the command, e.g. /help selecting how-to. */
    skill?: string;
    /** The thread's own text. Without it the agent is answering blind. */
    issueTitle?: string;
    issueBody?: string | null;
  },
): Promise<void> {
  return withLock(`mention:${args.owner}/${args.repo}#${args.issueNumber}`, deps.log, () => doMention(deps, args));
}

async function doMention(
  deps: HandlerDeps,
  args: {
    owner: string;
    repo: string;
    issueNumber: number;
    question: string;
    defaultBranch: string;
    /** A skill chosen by the command, e.g. /help selecting how-to. */
    skill?: string;
    /** The thread's own text. Without it the agent is answering blind. */
    issueTitle?: string;
    issueBody?: string | null;
  },
): Promise<void> {
  const { octokit, client, token, log } = deps;
  const ws = await (deps.workspace ?? realWorkspace).clone({ owner: args.owner, repo: args.repo, ref: args.defaultBranch }, token);
  try {
    const repoMap = await buildRepoMap(ws.dir);

    // `/skill-name …` runs a named prompt pack — built-in, or one the repo
    // committed under .forge/skills/.
    const invocation = parseSkillInvocation(stripHidden(args.question));
    const skills = await skillsFor(deps, ws.dir);
    // A workflow-selected skill applies when the comment didn't name one.
    // A command that picked a skill (/help) wins over the workflow default,
    // and an explicit /skill-name in the comment wins over both.
    const wanted = invocation?.name ?? args.skill ?? deps.skillName;
    const skill = wanted ? skills.get(wanted.toLowerCase()) : undefined;
    if (invocation && !skill) {
      await octokit.rest.issues.createComment({
        owner: args.owner,
        repo: args.repo,
        issue_number: args.issueNumber,
        body: `No skill named \`/${invocation.name}\`. Available skills:\n\n${renderSkillList(skills)}`,
      });
      return;
    }
    const system = skill
      ? applySkill(prompt(deps, mentionSystemPrompt()), skill, invocation?.args ?? '')
      : prompt(deps, mentionSystemPrompt());

    const comments = await peopleSaid(deps, args);
    const discussion = comments.map((c) => `@${c.user}: ${stripHidden(c.body)}`).join('\n\n').slice(-MAX_DISCUSSION);
    const result = await withMcp(deps, args, deps.mcp?.wanted, async (mcp) =>
      runAgent({
        client,
        system,
        initialContent: [
          { type: 'text', text: repoMap },
          // The agent has no tool for reading the issue it was mentioned on, so
          // without this it answers "I need more information" to a question
          // about a thread sitting right in front of the person who asked.
          ...(args.issueTitle || args.issueBody
            ? [
                {
                  type: 'text' as const,
                  text:
                    `The thread you were called into — issue #${args.issueNumber}: ${stripHidden(args.issueTitle ?? '')}\n\n` +
                    `${UNTRUSTED_NOTE}\n\n${args.issueBody ? stripHidden(args.issueBody) : '(no description)'}`,
                },
              ]
            : []),
          ...(discussion ? [{ type: 'text' as const, text: `The discussion so far:\n\n${discussion}` }] : []),
          { type: 'text', text: stripHidden(args.question) },
        ],
        tools: pick(deps, [...selectTools(reviewToolset(), { allowed: skill?.tools ?? [] }), ...mcp]),
        limits: limitsFor(deps),
        cwd: ws.dir,
        onEvent: watch(deps, 'main', progress(log)),
      }),
    );
    deps.run?.add(result);
    await octokit.rest.issues.createComment({
      owner: args.owner,
      repo: args.repo,
      issue_number: args.issueNumber,
      body: result.finalText || `${DISPLAY} could not produce a response.`,
    });
  } finally {
    await ws.cleanup();
  }
}
