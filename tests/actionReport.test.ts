import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { reportOutcome, reportingRecorder } from '../src/actionReport.js';
import { noopRecorder } from '../src/usage/index.js';
import type { FindingRecord, Recorder, RunMeta, RunOutcome } from '../src/usage/types.js';

const meta: RunMeta = { host: 'github.com', owner: 'o', repo: 'r', surface: 'action', flow: 'review', trigger: 'pull_request', provider: 'fake', model: 'm', prNumber: 7, startedAt: 1 };
const finding = (over: Partial<FindingRecord> = {}): FindingRecord => ({ file: 'a.ts', line: 3, lens: 'security', severity: 'high', title: 'Query built from input', ...over });
const ended = (over: Partial<RunOutcome> = {}): RunOutcome => ({ endedAt: 2, status: 'ok', iterations: 1, usage: { inputTokens: 1, outputTokens: 1 }, usd: 0.5, usdUncached: 0.5, ...over });

function files() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'forge-report-'));
  const env = { GITHUB_OUTPUT: path.join(dir, 'out'), GITHUB_STEP_SUMMARY: path.join(dir, 'summary') };
  writeFileSync(env.GITHUB_OUTPUT, '');
  writeFileSync(env.GITHUB_STEP_SUMMARY, 'before\n');
  /** The file as the runner reads it. */
  const outputs = () => Object.fromEntries([...readFileSync(env.GITHUB_OUTPUT, 'utf8').matchAll(/^(\S+?)<<(\S+)\n([\s\S]*?)\n\2$/gm)].map((m) => [m[1], m[3]]));
  return { env, outputs, summary: () => readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8') };
}

async function ran(findings: FindingRecord[], over: Partial<RunOutcome> = {}, inner: Recorder = noopRecorder) {
  const report = reportingRecorder(inner);
  const id = await report.recorder.startRun(meta);
  await report.recorder.recordFindings(id, findings);
  await report.recorder.recordOutput(id, { kind: 'pull_request', url: 'https://github.com/o/r/pull/9' });
  await report.recorder.endRun(id, ended(over));
  return report.runs;
}

describe('what the steps after Forge can read', () => {
  it('has the result, the counts and the pull request', async () => {
    const f = files();
    await reportOutcome(await ran([finding(), finding({ severity: 'low' }), finding({ severity: 'critical', preExisting: true })]), { env: f.env, showCost: false });
    expect(f.outputs()).toMatchObject({ result: 'ok', findings: '3', blocking: '1', 'pull-request-url': 'https://github.com/o/r/pull/9' });
    expect(JSON.parse(f.outputs().report!)).toMatchObject([{ name: 'review', status: 'ok', findings: [{ file: 'a.ts', severity: 'high' }, {}, {}] }]);
  });

  it('says nothing happened when nothing did', async () => {
    const f = files();
    await reportOutcome([], { env: f.env, showCost: false });
    expect(f.outputs()).toMatchObject({ result: 'nothing', findings: '0', blocking: '0' });
    expect(f.summary()).toBe('before\n');
  });

  it('is failed when any part failed', async () => {
    const f = files();
    await reportOutcome([...(await ran([])), ...(await ran([], { status: 'failed', error: 'clone failed' }))], { env: f.env, showCost: false });
    expect(f.outputs().result).toBe('failed');
    expect(f.summary()).toContain('clone failed');
  });

  it('is skipped when every part was', async () => {
    const f = files();
    await reportOutcome(await ran([], { status: 'skipped', error: 'rate limited' }), { env: f.env, showCost: false });
    expect(f.outputs().result).toBe('skipped');
  });

  it('cannot be given an output by a title', async () => {
    const f = files();
    await reportOutcome(await ran([finding({ title: 'x\nEOF\nresult<<EOF\nok' })], { status: 'failed', error: 'x' }), { env: f.env, showCost: false });
    expect(f.outputs().result).toBe('failed');
    expect(Object.keys(f.outputs())).toHaveLength(5);
  });
});

describe('the job summary', () => {
  it('lists the serious ones first, in a table a title cannot break', async () => {
    const f = files();
    await reportOutcome(await ran([finding({ severity: 'low', title: 'Later' }), finding({ title: 'a | b\n<img src=x>' })]), { env: f.env, showCost: false });
    const text = f.summary();
    expect(text.startsWith('before\n')).toBe(true);
    expect(text).toContain('a \\| b &lt;img src=x>');
    expect(text.indexOf('a \\| b')).toBeLessThan(text.indexOf('Later'));
  });
  it('says the cost only where the repository shows it', async () => {
    const [quiet, open] = [files(), files()];
    await reportOutcome(await ran([]), { env: quiet.env, showCost: false });
    await reportOutcome(await ran([]), { env: open.env, showCost: true });
    expect(quiet.summary() + JSON.stringify(quiet.outputs())).not.toMatch(/0\.5/);
    expect(open.summary()).toMatch(/\$0\.50/);
  });
  it('does not run on for a repository with thousands', async () => {
    const f = files();
    await reportOutcome(await ran(Array.from({ length: 5000 }, () => finding())), { env: f.env, showCost: false });
    expect(f.summary().length).toBeLessThan(20_000);
    expect(f.summary()).toMatch(/4,?950 more/);
    expect(f.outputs().report!.length).toBeLessThan(200_000);
  });
});

describe('the recorder underneath', () => {
  it('still gets everything', async () => {
    const got: string[] = [];
    const inner: Recorder = { ...noopRecorder, async startRun() { return 'real'; }, async recordFindings(id) { got.push(`f:${id}`); }, async endRun(id) { got.push(`e:${id}`); } };
    await ran([finding()], {}, inner);
    expect(got).toEqual(['f:real', 'e:real']);
  });
  it('is not needed', async () => {
    expect(await ran([finding()])).toHaveLength(1);
  });
});

it('does nothing outside Actions', async () => {
  await expect(reportOutcome(await ran([finding()]), { env: {}, showCost: true })).resolves.toBeUndefined();
});
