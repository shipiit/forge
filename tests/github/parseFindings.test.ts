import { describe, it, expect } from 'vitest';
import { parseFindings, readFindings } from '../../src/github/review.js';

const f = { file: 'a.ts', startLine: 1, endLine: 2, lens: 'quality', severity: 'low', category: 'c', title: 't', body: 'b' };

describe('readFindings', () => {
  it.each([
    ['a bare array', JSON.stringify([f])],
    ['a fenced array', '```json\n' + JSON.stringify([f]) + '\n```'],
    ['an array after prose with brackets', `I read [a.ts] and arr[0].\n\n${JSON.stringify([f])}`],
    ['a suggestion that contains a code fence', '```json\n' + JSON.stringify([{ ...f, suggestion: '```ts\nx[0]\n```' }]) + '\n```'],
    ['prose with a fenced snippet first', '```ts\nconst a = 1;\n```\nFindings:\n' + JSON.stringify([f])],
    ['brackets inside strings', JSON.stringify([{ ...f, body: 'use ] and [ and \\" here' }])],
  ])('reads %s', (_name, text) => {
    const out = readFindings(text);
    expect(out.complete).toBe(true);
    expect(out.findings).toHaveLength(1);
  });

  it('tells an empty list from no answer', () => {
    expect(readFindings('[]')).toEqual({ findings: [], complete: true });
    expect(readFindings('Nothing to report: []')).toEqual({ findings: [], complete: true });
    expect(readFindings('```json\n[]\n```')).toEqual({ findings: [], complete: true });
    for (const text of ['', 'looks good', '[1, 2]', '[{"file":"a"', 'see [this]']) expect(readFindings(text), text).toEqual({ findings: [], complete: false });
  });

  it('keeps the good findings of a list with a bad one, and says it is not complete', () => {
    const out = readFindings(JSON.stringify([f, { file: 'a.ts', title: 'no severity', endLine: 3 }]));
    expect(out.findings).toHaveLength(1);
    expect(out.complete).toBe(false);
  });

  it('uses the last list when the model corrected itself', () => {
    const out = readFindings(`${JSON.stringify([f, f])}\nCorrection:\n${JSON.stringify([f])}`);
    expect(out.findings).toHaveLength(1);
  });

  it('is quick on hostile input', () => {
    const started = Date.now();
    readFindings('['.repeat(200_000));
    readFindings('[{"'.repeat(60_000));
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('backs parseFindings', () => {
    expect(parseFindings(JSON.stringify([f]))).toHaveLength(1);
    expect(parseFindings('nope')).toEqual([]);
  });
});
