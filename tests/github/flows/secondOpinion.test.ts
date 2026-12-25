import { describe, it, expect } from 'vitest';
import { handleAudit, handlePrReview, type HandlerDeps } from '../../../src/github/handlers.js';
import type { ReviewFinding } from '../../../src/github/review.js';
import type { ChatRequest, LLMClient } from '../../../src/providers/types.js';
import { pullRequest, say } from '../../helpers/pullRequest.js';

const finding: ReviewFinding = { file: 'a.js', startLine: 1, endLine: 1, lens: 'security', severity: 'critical', category: 'CWE-89', title: 'SQL injection', body: 'b' };
const reject = '[{"id":0,"verdict":"rejected","reason":"it is escaped"}]';
const confirm = '[{"id":0,"verdict":"confirmed"}]';
const asksToVerify = (req: ChatRequest) => req.system.includes('verifier');

function other(answer: string | Error, usage = { inputTokens: 1, outputTokens: 1 }) {
  const requests: ChatRequest[] = [];
  const client: LLMClient = {
    id: 'openai',
    model: 'gpt-4.1',
    supportsVision: false,
    async chat(req) {
      requests.push(req);
      if (answer instanceof Error) throw answer;
      return { ...say(answer), usage };
    },
  };
  return { client, requests };
}

async function review(verifier: HandlerDeps['verifier'], deps: Partial<HandlerDeps> = {}) {
  const pr = pullRequest({ viewer: 'shipit-forge[bot]', chat: (_n, req) => say(asksToVerify(req) ? confirm : JSON.stringify([finding])), deps: { ...(verifier ? { verifier } : {}), ...deps } });
  await handlePrReview(pr.deps, { owner: 'o', repo: 'r', pullNumber: 1 });
  return { ...pr, own: pr.seen.requests.filter(asksToVerify) };
}

describe('verifying a review with another model', () => {
  it('asks the other one, and only for that', async () => {
    const second = other(reject);
    const pr = await review({ client: second.client });
    expect(second.requests).toHaveLength(1);
    expect(asksToVerify(second.requests[0]!)).toBe(true);
    expect(pr.own).toHaveLength(0);
    expect(pr.seen.reviews[0]?.comments).toEqual([]);
    expect(pr.lastEdit()).toContain('`gpt-4.1` (openai)');
  });

  it('falls back to its own model when the other fails, and says so without the details', async () => {
    const pr = await review({ client: other(new Error('401 key sk-internal')).client });
    expect(pr.own).toHaveLength(1);
    expect(pr.seen.reviews[0]?.comments).toHaveLength(1);
    expect(pr.lastEdit()).toMatch(/second verifier could not be used/i);
    expect(pr.lastEdit()).not.toContain('sk-internal');
    expect(pr.lastEdit()).not.toContain('gpt-4.1');
  });

  it('says so when one was chosen that is not set up', async () => {
    const pr = await review({ problem: 'Missing credentials for OpenAI. Set one of: OPENAI_API_KEY' });
    expect(pr.own).toHaveLength(1);
    expect(pr.lastEdit()).toMatch(/second verifier could not be used/i);
    expect(pr.lastEdit()).not.toContain('OPENAI_API_KEY');
  });

  it('says nothing about it when nobody asked for one', async () => {
    expect((await review(undefined)).lastEdit()).not.toMatch(/second verifier/i);
  });

  it('adds up what each model costs at its own price', async () => {
    const second = other(confirm, { inputTokens: 1_000_000, outputTokens: 0 });
    const pr = await review({ client: second.client }, { showCost: true });
    expect(pr.lastEdit()).toContain('$2.0000');
    expect(pr.lastEdit()).toContain('`gpt-4.1`');
    expect(pr.lastEdit()).toContain('`fake`');
  });

  it('checks an audit with it too', async () => {
    const second = other(reject);
    const pr = pullRequest({ chat: () => say(`${JSON.stringify([finding])}`), deps: { verifier: { client: second.client }, externalScanners: false } });
    await handleAudit(pr.deps, { owner: 'o', repo: 'r', issueNumber: 1, ref: 'main' });
    expect(second.requests.length).toBeGreaterThan(0);
    expect(pr.seen.requests.filter(asksToVerify)).toHaveLength(0);
  });
});
