import { describe, expect, it, vi } from 'vitest';
import { handlePrReview } from '../../../src/github/handlers.js';
import { pullRequest, say } from '../../helpers/pullRequest.js';

const ADDRESS = 'https://github.com/o/r/pull/1#pullrequestreview-9';

async function reviewed(answer: unknown) {
  const output = vi.fn();
  const pr = pullRequest({ chat: () => say('[]') });
  pr.deps.octokit.rest.pulls.createReview = async () => answer;
  pr.deps.run = { id: 'r', listen: () => () => {}, add: (r) => r, findings: vi.fn(), artifact: vi.fn(), output, link: vi.fn(), skip: vi.fn() };
  await handlePrReview(pr.deps, { owner: 'o', repo: 'r', pullNumber: 1 });
  return output;
}

describe('the run remembers the review it posted', () => {
  it('with its address on GitHub', async () => {
    expect(await reviewed({ data: { html_url: ADDRESS } })).toHaveBeenCalledWith('comment', { url: ADDRESS, title: 'Review of pull request #1' });
  });
  it.each([[undefined], [{}], [{ data: null }], [{ data: { html_url: '' } }], [{ data: { html_url: 7 } }]])('and nothing when GitHub gave no address: %j', async (answer) => {
    expect(await reviewed(answer)).not.toHaveBeenCalled();
  });
});
