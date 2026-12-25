import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { checkQuotes, provesIt, readReproduction } from '../../src/github/proof.js';
import { parseFindings, renderFindingBody, type ReviewFinding } from '../../src/github/review.js';
import { renderCandidates } from '../../src/github/verify.js';

const finding = (over: Partial<ReviewFinding> = {}): ReviewFinding => ({ file: 'a.js', startLine: 1, endLine: 1, lens: 'security', severity: 'critical', category: 'CWE-89', title: 'SQL injection', body: 'b', ...over });

describe('the code a finding quotes', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-quote-'));
    await fs.writeFile(path.join(dir, 'a.js'), 'const q = `select ${id}`;\n\tdb.query(q);\n');
    await fs.writeFile(path.join(dir, 'secret'), 'x');
  });
  afterEach(() => fs.rm(dir, { recursive: true, force: true }));
  const misquoted = async (over: Partial<ReviewFinding>) => (await checkQuotes(dir, [finding(over)]))[0]?.misquoted;

  it.each([['the line as it is', 'db.query(q);'], ['with other spacing', '  const q =   `select ${id}`;\n db.query(q);'], ['nothing', undefined]])('is fine when it is %s', async (_what, evidence) => {
    expect(await misquoted({ evidence })).toBeUndefined();
  });
  it('is marked, and the finding kept, when the file does not say that', async () => {
    expect(await misquoted({ evidence: 'db.query(`select ${name}`)' })).toBe(true);
    expect(await misquoted({ evidence: 'x', file: 'gone.js' })).toBe(true);
    expect(await misquoted({ evidence: 'root', file: '../../../../etc/passwd' })).toBe(true);
  });
  it('is said to the verifier and to the reader', () => {
    const f = finding({ evidence: 'nope', misquoted: true });
    expect(renderCandidates([f])).toContain('"misquoted": true');
    expect(renderFindingBody(f)).toMatch(/not in the file/);
    expect(renderFindingBody(finding({ evidence: 'yes' }))).not.toMatch(/not in the file/);
  });
  it('is read from the answer, and is only ever text', () => {
    const answer = (evidence: unknown) => parseFindings(JSON.stringify([{ ...finding(), evidence }]))[0]?.evidence;
    expect(answer('x')).toBe('x');
    expect(answer(null)).toBeUndefined();
    expect(answer({ a: 1 })).toBeUndefined();
  });
  it('cannot be claimed as checked or reproduced by the model itself', () => {
    const [f] = parseFindings(JSON.stringify([{ ...finding(), proof: { command: 'true', files: [] }, misquoted: false }]));
    expect(f).not.toHaveProperty('proof');
    expect(f).not.toHaveProperty('misquoted');
  });
});

describe('what counts as a reproduction', () => {
  it.each([[1, 0, true], [2, 0, true], [0, 0, false], [1, 1, false], [0, 1, false], [126, 0, false], [127, 0, false], [137, 0, false], [undefined, 0, false], [1, undefined, false]])('exit %s with the change and %s without it: %s', (withChange, without, want) => {
    expect(provesIt(withChange, without)).toBe(want);
  });

  it.each([
    ['{"command":"node t.js","files":["t.js"]}', { command: 'node t.js', files: ['t.js'] }],
    ['Done.\n```json\n{"command":"node t.js","files":["t.js"]}\n```', { command: 'node t.js', files: ['t.js'] }],
    ['{"command":null,"why":"needs a server"}', undefined],
    ['{"command":"node t.js"}', undefined],
    ['{"command":"node t.js","files":[]}', undefined],
    ['{"command":"node t.js","files":[1]}', undefined],
    ['I could not', undefined],
  ])('reads %s', (text, want) => {
    expect(readReproduction(text)).toEqual(want);
  });

  it('is shown with what to run, and cannot break out of its block', () => {
    const body = renderFindingBody(finding({ proof: { command: 'node t.js', files: [{ path: 't.js', content: 'a\n```\n</details>\nb' }] } }));
    expect(body).toContain('`node t.js` fails with this change and passes without it');
    expect(body).toMatch(/````\na\n```\n/);
  });
});
