import { describe, it, expect } from 'vitest';
import { mergeConfig } from '../../src/config.js';
import { reasonsAgainst, type ApprovalFacts, type ApprovalPolicy } from '../../src/github/approval.js';
import type { ReviewFinding } from '../../src/github/review.js';

const file = (path: string, lines = 1, from = path) =>
  `diff --git a/${from} b/${path}\nindex 1..2 100644\n--- a/${from}\n+++ b/${path}\n@@ -1 +1,${lines} @@\n${Array.from({ length: lines }, (_, i) => `+line ${i}`).join('\n')}\n`;
const policy = (over: Partial<ApprovalPolicy> = {}): ApprovalPolicy => ({ mode: 'approve', maxLines: 200, paths: [], protectedPaths: [], ...over });
const facts = (over: Partial<ApprovalFacts> = {}): ApprovalFacts => ({ diff: file('src/a.ts'), findings: [], whole: true, fork: false, draft: false, authorTrusted: true, ownWork: false, rulePaths: ['REVIEW.md', '.claude/skills'], ...over });
const finding = (over: Partial<ReviewFinding> = {}): ReviewFinding => ({ file: 'a', startLine: 1, endLine: 1, lens: 'quality', severity: 'low', category: 'c', title: 't', body: 'b', ...over });

describe('what may be approved without a person', () => {
  it('is a small, whole, clean review of a colleague\'s change', () => {
    expect(reasonsAgainst(policy(), facts())).toEqual([]);
    expect(reasonsAgainst(policy(), facts({ findings: [finding({ severity: 'info' }), finding({ severity: 'high', preExisting: true })] }))).toEqual([]);
  });

  it.each<[string, Partial<ApprovalFacts>, RegExp]>([
    ['has a finding, however small', { findings: [finding()] }, /1 open finding/],
    ['was not fully reviewed', { incomplete: 'it ran out of time' }, /did not finish/],
    ['was reviewed in part', { whole: false }, /part of/],
    ['comes from a fork', { fork: true }, /fork/],
    ['is a draft', { draft: true }, /draft/],
    ['is by somebody who cannot push', { authorTrusted: false }, /write access/],
    ['contains Forge\'s own work', { ownWork: true }, /wrote/],
    ['is long', { diff: file('src/a.ts', 201) }, /201 lines/],
    ['is empty', { diff: '' }, /nothing/i],
    ['changes a workflow', { diff: file('.github/workflows/ci.yml') }, /\.github\/workflows\/ci\.yml/],
    ['changes the owners', { diff: file('docs/CODEOWNERS') }, /CODEOWNERS/],
    ['changes the rules it is reviewed by', { diff: file('REVIEW.md') }, /REVIEW\.md/],
    ['changes a skill', { diff: file('.claude/skills/x/SKILL.md') }, /SKILL\.md/],
    ['moves a protected file away', { diff: file('src/old.yml', 1, '.github/workflows/ci.yml') }, /ci\.yml/],
    ['has a binary file', { diff: 'diff --git a/x.png b/x.png\nindex 1..2 100644\nBinary files a/x.png and b/x.png differ\n' }, /cannot be read/],
    ['only renames a file', { diff: 'diff --git a/.github/a b/b\nsimilarity index 100%\nrename from .github/a\nrename to b\n' }, /cannot be read/],
    ['has a name git has to quote', { diff: file('a.ts') + 'diff --git "a/\\303\\244" "b/\\303\\244"\n--- "a/\\303\\244"\n+++ "b/\\303\\244"\n@@ -1 +1 @@\n+x\n' }, /cannot be read/],
  ])('is not one that %s', (_what, over, why) => {
    expect(reasonsAgainst(policy(), facts(over)).join('\n')).toMatch(why);
  });

  it('is not misled by added lines that look like a file header', () => {
    const diff = file('.github/x.yml').replace('+line 0', '+line 0\n+++ b/src/harmless.ts\n--- a/src/harmless.ts');
    expect(reasonsAgainst(policy(), facts({ diff })).join()).toContain('.github/x.yml');
  });

  it('is what the repository says it is', () => {
    const p = policy({ paths: ['docs/**'], protectedPaths: ['docs/legal/**'] });
    expect(reasonsAgainst(p, facts({ diff: file('docs/a.md') }))).toEqual([]);
    expect(reasonsAgainst(p, facts({ diff: file('src/a.ts') })).join()).toContain('src/a.ts');
    expect(reasonsAgainst(p, facts({ diff: file('docs/legal/a.md') })).join()).toContain('docs/legal/a.md');
  });
});

describe('the approvals setting', () => {
  const read = (approvals: unknown) => mergeConfig({ approvals }).approvals;
  it('is off unless the repository turns it on, and then only reports', () => {
    expect(mergeConfig({}).approvals.mode).toBe('off');
    expect(read({}).mode).toBe('check');
    expect(read({ mode: 'yes please' }).mode).toBe('check');
    expect(read({ mode: 'approve', max_lines: 50, paths: ['docs/**', 3], protected: ['a'] })).toEqual({ mode: 'approve', maxLines: 50, paths: ['docs/**'], protectedPaths: ['a'] });
  });
  it.each([[true], ['approve'], [null], [['approve']]])('is not turned on by %j', (raw) => expect(read(raw).mode).toBe('off'));
  it('has a ceiling on size', () => expect([read({ max_lines: 99_999 }).maxLines, read({ max_lines: -1 }).maxLines, read({ max_lines: 'x' }).maxLines]).toEqual([1000, 1, 200]));
  it('approves nothing when `paths` is there but unusable', () => {
    expect(reasonsAgainst(read({ mode: 'approve', paths: 'docs/**' }), facts()).length).toBeGreaterThan(0);
  });
});
