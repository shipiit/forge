import { describe, it, expect } from 'vitest';
import { changedParts, parseReviewed, renderReviewed, reviewedMarker, reviewParts } from '../../src/github/incremental.js';

const SHA = 'a'.repeat(40);
const file = (name: string, line: string, at = '-1,3 +1,3', blob = '1111111..2222222', fn = ' function one() {') =>
  `diff --git a/${name} b/${name}\nindex ${blob} 100644\n--- a/${name}\n+++ b/${name}\n@@ ${at} @@${fn}\n context\n-old\n+${line}\n`;

describe('what is the same after a rebase', () => {
  const before = file('a.ts', 'A') + file('b.ts', 'B');

  it('a change that only moved down the file', () => {
    const after = file('a.ts', 'A', '-90,3 +95,3', '3333333..4444444') + file('b.ts', 'B');
    expect(changedParts(after, reviewParts(before))).toEqual(new Set());
  });
  it('every file but the one that says something else now', () => {
    expect(changedParts(file('a.ts', 'A') + file('b.ts', 'EVIL'), reviewParts(before))).toEqual(new Set(['b.ts']));
  });
  it('not a change that moved into another function', () => {
    expect(changedParts(file('a.ts', 'A', '-1,3 +1,3', '1111111..2222222', ' function admin() {'), reviewParts(before))).toEqual(new Set(['a.ts']));
  });
  it('not the same change in another file', () => {
    expect(changedParts(file('c.ts', 'A'), reviewParts(before))).toEqual(new Set(['c.ts']));
  });
  it('not a picture with other bytes, whose diff shows no lines', () => {
    const image = (blob: string) => `diff --git a/x.png b/x.png\nindex ${blob} 100644\nBinary files a/x.png and b/x.png differ\n`;
    expect(changedParts(image('1111111..3333333'), reviewParts(image('1111111..2222222')))).toEqual(new Set(['x.png']));
  });
  it('not a file whose mode changed', () => {
    const mode = (m: string) => `diff --git a/x.sh b/x.sh\nold mode 100644\nnew mode ${m}\n`;
    expect(changedParts(mode('100755'), reviewParts(mode('100644')))).toEqual(new Set(['x.sh']));
  });
  it('nothing, for a pull request too large to remember', () => {
    const many = Array.from({ length: 301 }, (_, i) => file(`f${i}.ts`, 'x')).join('');
    expect(reviewParts(many)).toEqual([]);
  });
});

describe('the note about it in the comment', () => {
  it('comes back as it was written', () => {
    const parts = reviewParts(file('a.ts', 'A'));
    expect(parseReviewed(`done\n\n${renderReviewed({ sha: SHA, parts })}`)).toEqual({ sha: SHA, parts });
  });
  it('reads one from before there were parts', () => {
    expect(parseReviewed(reviewedMarker(SHA))).toEqual({ sha: SHA, parts: [] });
  });
  it('takes the last one, after any text that quotes one', () => {
    const mine = { sha: SHA, parts: reviewParts(file('a.ts', 'A')) };
    const quoted = { sha: 'c'.repeat(40), parts: reviewParts(file('b.ts', 'B')) };
    expect(parseReviewed(`${renderReviewed(quoted)}\n${renderReviewed(mine)}`)).toEqual(mine);
  });
  it('does not take the parts of one note for another', () => {
    const quoted = { sha: 'c'.repeat(40), parts: reviewParts(file('b.ts', 'B')) };
    expect(parseReviewed(`${renderReviewed(quoted)}\n${reviewedMarker(SHA)}`)).toEqual({ sha: SHA, parts: [] });
  });
  it.each([undefined, null, '', 'nothing here'])('is absent from %j', (body) => {
    expect(parseReviewed(body)).toBeUndefined();
  });
  it('is nothing when there is no commit to name', () => {
    expect(renderReviewed(undefined)).toBe('');
  });
});
