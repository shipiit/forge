import { describe, it, expect } from 'vitest';
import type { AgentResult } from '../../src/agent/loop.js';
import { askForReport, parseSliceReport, renderAuditNotes } from '../../src/audit/report.js';
import { runAudit } from '../../src/audit/run.js';
import type { AuditSlice } from '../../src/audit/slices.js';
import { renderAuditReport } from '../../src/github/review.js';

const f = { file: 'a.py', startLine: 3, endLine: 3, lens: 'security', severity: 'high', category: 'CWE-89', title: 'SQLi', body: 'b' };
const envelope = (over = {}) => JSON.stringify({ findings: [], coverage: [{ row: 5, verdict: 'PASS', note: 'a.py:3' }], checked: [], notTested: [], ...over });
const ended = (finalText: string, stoppedBy: AgentResult['stoppedBy'] = 'end'): AgentResult => ({ finalText, stoppedBy, iterations: 1, messages: [], usage: { inputTokens: 1, outputTokens: 1 } });
const slice: AuditSlice = { id: 'inj', title: 'inj', rows: [5], needs: 'always', prompt: 'p' };
const audit = (result: AgentResult) => runAudit({ slices: [slice], log: () => {}, find: async () => result, verify: async () => ended('[{"id":0,"verdict":"confirmed"}]') });
const row5 = (o: Awaited<ReturnType<typeof runAudit>>) => o.coverage.find((c) => c.row === 5)!;

describe('a slice that did not finish', () => {
  it.each<[string, AgentResult]>([
    ['ran out of turns', ended(envelope(), 'limit')],
    ['ran out of money', ended(envelope(), 'budget')],
    ['was cut off', ended(envelope().slice(0, -20), 'truncated')],
    ['answered in prose', ended('I checked everything and it is fine.')],
  ])('that %s cannot pass a row', async (_why, result) => {
    const out = await audit(result);
    expect(row5(out).verdict).toBe('NOT TESTED');
    expect(row5(out).note).toMatch(/did not finish/);
    expect(out.unfinished.map((u) => u.id)).toEqual(['inj']);
  });

  it('keeps what it found and the row it failed', async () => {
    const out = await audit(ended(envelope({ findings: [f], coverage: [{ row: 5, verdict: 'FAIL', note: 'a.py:3' }] }), 'limit'));
    expect(out.findings).toHaveLength(1);
    expect(row5(out).verdict).toBe('FAIL');
  });

  it('leaves a finished one alone', async () => {
    const out = await audit(ended(envelope()));
    expect(row5(out).verdict).toBe('PASS');
    expect(out.unfinished).toEqual([]);
  });
});

describe('the audit report', () => {
  const outcome = (over = {}) => ({ findings: [], coverage: [], results: [], rejected: [], verified: true, ran: ['inj'], failed: [], unfinished: [], ...over });

  it('is only clean when every specialist finished', () => {
    expect(renderAuditReport([], 'Forge')).toContain('No vulnerabilities found');
    const partial = renderAuditReport([], 'Forge', 2);
    expect(partial).not.toContain('✅');
    expect(partial).toMatch(/2 specialists did not finish/);
    expect(renderAuditReport([], 'Forge', 1)).toMatch(/1 specialist did not finish/);
  });

  it('names who did not finish, and does not claim a check that never ran', () => {
    const notes = renderAuditNotes(outcome({ unfinished: [{ id: 'inj', why: 'it ran out of time' }], failed: ['llm'] }), []);
    expect(notes).toMatch(/inj specialist did not finish: it ran out of time/);
    expect(notes).toMatch(/llm specialist failed/);
    expect(renderAuditNotes(outcome({ verified: false }), [])).toMatch(/unverified/);
  });
});

describe('reading a slice report', () => {
  it('is not confused by braces in prose, fences, or strings', () => {
    const doc = envelope({ findings: [{ ...f, body: 'use `{ id }` and "}" here' }] });
    const out = parseSliceReport(`I read {config} first.\n\`\`\`json\n${doc}\n\`\`\`\nThat {is} all.`);
    expect(out).toMatchObject({ complete: true });
    expect(out.findings).toHaveLength(1);
    expect(out.coverage).toHaveLength(1);
  });

  it('keeps the findings of a report cut off after them', () => {
    const cut = envelope({ findings: [f] }).slice(0, -30);
    const out = parseSliceReport(cut);
    expect(out.findings).toHaveLength(1);
    expect(out.complete).toBe(false);
  });

  it('is incomplete when a finding is malformed', () => {
    expect(parseSliceReport(envelope({ findings: [{ title: 'x' }] })).complete).toBe(false);
  });

  it('asks again only when the report cannot be used', () => {
    expect(askForReport(envelope())).toBeUndefined();
    expect(askForReport('all good')).toMatch(/JSON object/);
  });
});
