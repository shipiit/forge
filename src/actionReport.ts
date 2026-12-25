import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import type { FindingRecord, OutputRecord, Recorder, RunMeta, RunOutcome } from './usage/types.js';
import { redactSecrets } from './util/resilience.js';

/** What Forge did, for the steps after it and for the job's summary page. */

export interface RunReport {
  name: string;
  status: RunOutcome['status'];
  error?: string;
  usd: number;
  findings: FindingRecord[];
  outputs: OutputRecord[];
}

/** GitHub cuts an output at 1 MB and a summary at 1 MB; a page nobody can read helps nobody much sooner. */
const MAX_LISTED = 50;
const MAX_REPORTED = 200;
const ORDER = ['critical', 'high', 'medium', 'low', 'info'];

/** A recorder that also keeps each run's result in memory. The one underneath gets everything it would have. */
export function reportingRecorder(inner: Recorder): { recorder: Recorder; runs: RunReport[] } {
  const runs: RunReport[] = [];
  const open = new Map<string, { run: RunReport; innerId: string }>();
  const at = (id: string) => open.get(id);
  const recorder: Recorder = {
    async startRun(meta: RunMeta) {
      const run: RunReport = { name: meta.routine ?? meta.flow, status: 'ok', usd: 0, findings: [], outputs: [] };
      const innerId = await inner.startRun(meta);
      const id = innerId || randomUUID();
      open.set(id, { run, innerId });
      runs.push(run);
      return id;
    },
    recordTurn: (id, turn) => inner.recordTurn(at(id)?.innerId ?? '', turn),
    recordTool: (id, tool) => inner.recordTool(at(id)?.innerId ?? '', tool),
    putArtifact: (id, kind, body) => inner.putArtifact(at(id)?.innerId ?? '', kind, body),
    async recordFindings(id, findings) {
      at(id)?.run.findings.push(...findings);
      await inner.recordFindings(at(id)?.innerId ?? '', findings);
    },
    async recordOutput(id, output) {
      at(id)?.run.outputs.push(output);
      await inner.recordOutput(at(id)?.innerId ?? '', output);
    },
    async endRun(id, outcome) {
      const known = at(id);
      if (known) Object.assign(known.run, { status: outcome.status, usd: outcome.usd, ...(outcome.error ? { error: redactSecrets(outcome.error) } : {}) });
      await inner.endRun(known?.innerId ?? '', outcome);
    },
    ...(inner.spentSince ? { spentSince: inner.spentSince.bind(inner) } : {}),
  };
  return { recorder, runs };
}

const isBlocking = (f: FindingRecord): boolean => !f.preExisting && (f.severity === 'critical' || f.severity === 'high');

function resultOf(runs: RunReport[]): string {
  if (runs.length === 0) return 'nothing';
  if (runs.some((r) => r.status === 'failed')) return 'failed';
  return runs.every((r) => r.status === 'skipped') ? 'skipped' : 'ok';
}

/** Text for a table cell or a line: no new row, no new column, no HTML. */
const plain = (text: string): string => text.replace(/\s+/g, ' ').replace(/</g, '&lt;').replace(/\|/g, '\\|').trim();

function summary(runs: RunReport[], showCost: boolean): string {
  const findings = runs.flatMap((r) => r.findings).sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity));
  const mark = { ok: '✅', failed: '❌', skipped: '➖' };
  const lines = runs.map((r) => {
    const links = r.outputs.flatMap((o) => (o.url ? [`[${plain(o.title ?? o.kind.replace('_', ' '))}](${o.url})`] : []));
    const cost = showCost && r.usd ? `$${r.usd.toFixed(2)}` : '';
    return `- ${mark[r.status]} **${plain(r.name)}** ${[r.status, r.error ? plain(r.error) : '', ...links, cost].filter(Boolean).join(' · ')}`;
  });
  const rows = findings.slice(0, MAX_LISTED).map((f) => `| ${f.severity}${f.preExisting ? ' (already there)' : ''} | \`${plain(f.file).replace(/`/g, '')}${f.line ? `:${f.line}` : ''}\` | ${plain(f.title).slice(0, 200)} |`);
  const table = rows.length ? ['', '| Severity | Where | What |', '| --- | --- | --- |', ...rows] : [];
  const rest = findings.length - rows.length;
  return ['## ShipIT Forge', '', ...lines, ...table, ...(rest > 0 ? ['', `…and ${rest} more.`] : []), ''].join('\n');
}

/** Write the Action's outputs and the job summary. Outside Actions there is nowhere to write them, and nothing happens. */
export async function reportOutcome(runs: RunReport[], o: { env?: NodeJS.ProcessEnv; showCost: boolean }): Promise<void> {
  const env = o.env ?? process.env;
  const findings = runs.flatMap((r) => r.findings);
  const reported = runs.map(({ usd: _usd, ...run }) => ({ ...run, findings: run.findings.slice(0, MAX_REPORTED).map(({ body: _body, suggestion: _suggestion, ...f }) => f) }));
  const outputs = {
    result: resultOf(runs),
    findings: String(findings.length),
    blocking: String(findings.filter(isBlocking).length),
    'pull-request-url': runs.flatMap((r) => r.outputs).find((out) => out.kind === 'pull_request')?.url ?? '',
    report: JSON.stringify(reported),
  };
  if (env.GITHUB_OUTPUT) {
    // A marker nobody can guess, so that no text can end its own output and start another.
    const end = `forge-${randomUUID()}`;
    await fs.appendFile(env.GITHUB_OUTPUT, Object.entries(outputs).map(([name, value]) => `${name}<<${end}\n${value}\n${end}\n`).join(''));
  }
  if (env.GITHUB_STEP_SUMMARY && runs.length) await fs.appendFile(env.GITHUB_STEP_SUMMARY, summary(runs, o.showCost));
}
