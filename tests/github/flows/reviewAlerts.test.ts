import { expect, it } from 'vitest';
import { handlePrReview } from '../../../src/github/handlers.js';
import { pullRequest, say } from '../../helpers/pullRequest.js';

const alert = {
  state: 'open',
  dependency: { package: { ecosystem: 'npm', name: 'lodash' }, manifest_path: 'package-lock.json' },
  security_advisory: { ghsa_id: 'GHSA-xxxx', summary: 'Command injection', severity: 'high' },
  security_vulnerability: { vulnerable_version_range: '< 4.17.21', first_patched_version: { identifier: '4.17.21' } },
};

/** Everything a review posts for a pull request whose lockfile ends up with this version. */
async function posted(version: string): Promise<string> {
  const pr = pullRequest({
    chat: () => say('[]'),
    diff: 'diff --git a/package-lock.json b/package-lock.json\n--- a/package-lock.json\n+++ b/package-lock.json\n@@ -1 +1 @@\n-{"a":1}\n+{"a":2}\n',
    files: { 'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/lodash': { version } } }) },
  });
  pr.deps.octokit.rest.dependabot = { listAlertsForRepo: async () => ({ data: [alert] }) };
  await handlePrReview(pr.deps, { owner: 'o', repo: 'r', pullNumber: 1 });
  return JSON.stringify([pr.seen.reviews, pr.seen.checks, pr.seen.edits, pr.seen.posted]);
}

it('a review lists an open alert the pull request leaves, and not one it fixes', async () => {
  expect(await posted('4.17.20')).toContain('Vulnerable dependency: lodash');
  expect(await posted('4.17.21')).not.toContain('Vulnerable dependency: lodash');
});
