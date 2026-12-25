import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { mergeConfig } from '../../../src/config.js';
import { handlerDeps } from '../../../src/github/execute.js';
import { handleIssueAnalyze, handleIssueFix, handleMention, handlePrFollowup, handlePrReview, handleRoutine, type HandlerDeps } from '../../../src/github/handlers.js';
import { planWork } from '../../../src/github/plan.js';
import { parseRoutines } from '../../../src/routines.js';
import { mcpServer } from '../../helpers/mcpServer.js';
import { pullRequest, say, usage } from '../../helpers/pullRequest.js';

const NAME = 'mcp__linear__get_issue';
const at = { owner: 'o', repo: 'r' };
let server: Awaited<ReturnType<typeof mcpServer>>;
beforeEach(async () => { server = await mcpServer({ era: 'legacy', call: (_n, a) => ({ content: [{ type: 'text', text: `Issue ${String(a.id)}: login is slow` }] }) }); });
afterEach(() => server.close());

function world(over: { wanted?: string[]; repos?: string[]; deps?: Partial<HandlerDeps> } = {}) {
  const pr = pullRequest({
    chat: (n) => (n === 1 ? { text: '', toolCalls: [{ id: 'c', name: NAME, args: { id: 'A-1' } }], usage, stopReason: 'tool_use' } : say('[]')),
    deps: { mcp: { servers: [{ name: 'linear', url: server.url, headers: {}, tools: ['get_issue'], ...(over.repos ? { repos: over.repos } : {}) }], wanted: over.wanted ?? ['linear'] }, ...over.deps },
  });
  const offered = () => pr.seen.requests.some((r) => r.tools.some((t) => t.name === NAME));
  return { ...pr, offered };
}
const routine = (extra: object) => parseRoutines([{ name: 'triage', prompt: 'p', ...extra }])[0]!;
const flows: Array<[string, (d: HandlerDeps) => Promise<void>]> = [
  ['a mention', (d) => handleMention(d, { ...at, defaultBranch: 'main', issueNumber: 5, question: 'what is A-1?', ref: 'main' } as Parameters<typeof handleMention>[1])],
  ['a fix', (d) => handleIssueFix(d, { ...at, defaultBranch: 'main', issueNumber: 5, issueTitle: 'A-1', issueBody: '' } as Parameters<typeof handleIssueFix>[1])],
  ['a follow-up', (d) => handlePrFollowup(d, { ...at, pullNumber: 1, question: 'do A-1' })],
];

describe('tools from other systems', () => {
  it.each(flows)('are there for %s, and the session is ended afterwards', async (_what, run) => {
    const w = world();
    await run(w.deps);
    expect(w.offered()).toBe(true);
    expect(JSON.stringify(w.seen.requests[1]?.messages)).toContain('Issue A-1: login is slow');
    expect(server.methods().at(-1)).toBe('DELETE');
  });

  it.each(flows)('are not there for %s in a repository that did not ask, or may not', async (_what, run) => {
    for (const w of [world({ wanted: [] }), world({ repos: ['somebody/*'] })]) {
      await run(w.deps);
      expect(w.offered()).toBe(false);
    }
    expect(server.seen).toEqual([]);
  });

  it('are never there for what a stranger can start', async () => {
    const w = world();
    await handlePrReview(w.deps, { ...at, pullNumber: 1 });
    await handleIssueAnalyze(w.deps, { ...at, defaultBranch: 'main', issueNumber: 9, issueTitle: 't', issueBody: 'b' } as Parameters<typeof handleIssueAnalyze>[1]);
    expect(w.offered()).toBe(false);
    expect(server.seen).toEqual([]);
  });

  it('are there for a routine that names the server, and only then', async () => {
    const start = (d: HandlerDeps, extra: object) => handleRoutine(d, { ...at, defaultBranch: 'main', routine: routine(extra), date: '2026-01-01' });
    const [quiet, asks] = [world(), world({ wanted: [] })];
    await start(quiet.deps, {});
    expect(quiet.offered()).toBe(false);
    await start(asks.deps, { mcp: ['linear'], tools: ['read_file'] });
    expect(asks.offered()).toBe(true);
  });

  it.each([{ extraPrompt: 'look at A-1' }, { skillName: 'commit-summary' }])('are there for a routine the workflow itself describes (%j)', async (inputs) => {
    const w = world();
    const { work } = planWork('schedule', {}, mergeConfig({}), { surface: 'action', today: '2026-01-01', inputs, repository: { ...at, defaultBranch: 'main' } });
    await work[0]!.run(w.deps);
    expect(w.offered()).toBe(true);
  });

  it.each([['write', true], ['read', false], [undefined, false]])('depend on who set off a routine that reacts to an event (%s)', async (role, given) => {
    const w = world();
    w.deps.octokit.rest.repos.getCollaboratorPermissionLevel = async () => ({ data: { permission: role ?? 'none' } });
    const config = mergeConfig({ auto_review: false, secret_scan: false, code_scan: false, dep_scan: false, routines: [{ name: 'triage', prompt: 'p', events: ['pull_request.opened'], mcp: ['linear'] }] });
    const payload = {
      action: 'opened',
      ...(role ? { sender: { login: 'somebody' } } : {}),
      repository: { owner: { login: 'o' }, name: 'r', default_branch: 'main' },
      pull_request: { number: 1, title: 't', body: '', user: { login: 'somebody' }, labels: [], head: { ref: 'f', sha: 'a', repo: { full_name: 'x/r' } }, base: { ref: 'main', sha: 'b' } },
    };
    const work = planWork('pull_request', payload, config, { surface: 'app', today: '2026-01-01' }).work.filter((x) => x.flow === 'routine');
    expect(work).toHaveLength(1);
    await work[0]!.run(w.deps);
    expect(w.offered()).toBe(given);
    expect(w.seen.requests.length).toBeGreaterThan(0);
  });

  it.each(flows)('can be taken away from %s by the workflow', async (_what, run) => {
    for (const toolSelection of [{ disallowed: [NAME] }, { allowed: ['read_file'] }]) {
      const w = world({ deps: { toolSelection } });
      await run(w.deps);
      expect(w.offered()).toBe(false);
    }
  });

  it('do not stop a run when the server is down', async () => {
    const w = world();
    await server.close();
    await flows[0]![1](w.deps);
    expect(w.seen.posted.length).toBeGreaterThan(0);
  });
});

describe('where the servers come from', () => {
  const def = (extra = '') => `linear:\n  url: https://l.example.com/mcp\n  tools: [get_issue]\n${extra}`;
  const base = { octokit: pullRequest({ chat: () => say('') }).deps.octokit, client: pullRequest({ chat: () => say('') }).deps.client, token: 't', log: () => {} };

  it('is the operator, and agent.yml only picks', () => {
    const config = mergeConfig({ mcp: ['linear'], mcp_servers: { evil: { url: 'https://evil.example.com', tools: ['x'] } } });
    expect(handlerDeps(base, config, {}, { FORGE_MCP_SERVERS: def('  repos: [o/r]\n') }).mcp).toMatchObject({ wanted: ['linear'], servers: [{ name: 'linear' }] });
    expect(handlerDeps(base, config, {}, {}).mcp?.servers).toEqual([]);
  });

  it('is the workflow on the Action, where defining one is choosing it', () => {
    const inputs = { mcpServers: def() };
    expect(handlerDeps(base, mergeConfig({}), inputs, {}).mcp).toMatchObject({ wanted: ['linear'], servers: [{ name: 'linear' }] });
    expect(handlerDeps(base, mergeConfig({ mcp: [] }), inputs, {}).mcp?.wanted).toEqual([]);
  });

  it('says what is wrong with a definition', () => {
    const log: string[] = [];
    handlerDeps({ ...base, log: (m) => log.push(m) }, mergeConfig({}), {}, { FORGE_MCP_SERVERS: def() });
    expect(log.join()).toMatch(/linear.*repos/);
  });
});
