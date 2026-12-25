import type { HandlerDeps } from './deps.js';

export interface FailedCheck {
  id: number;
  name: string;
  app?: { slug?: string } | null;
  output?: { summary?: string | null; text?: string | null };
}

interface Where {
  owner: string;
  repo: string;
}

const LOG_CHARS = 8_000;
const MAX_ANNOTATIONS = 30;

const field = (v: unknown, key: string): unknown => (typeof v === 'object' && v !== null ? Reflect.get(v, key) : undefined);

/**
 * The part of an Actions log worth reading: what leads up to the last error.
 *
 * The end of a log is cleanup and the start is setup. The failure is just above
 * the `##[error]` line the runner writes when a step fails.
 */
export function failureLines(log: string, max = LOG_CHARS): string {
  const lines = log
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
    .split('\n')
    .map((l) => l.replace(/^\uFEFF?\d{4}-\d{2}-\d{2}T[\d:.]+Z /, '').trimEnd());
  const lastError = lines.map((l) => l.startsWith('##[error]')).lastIndexOf(true);
  return lines
    .slice(0, lastError < 0 ? undefined : lastError + 1)
    .join('\n')
    .trim()
    .slice(-max);
}

function asText(data: unknown): string {
  if (typeof data === 'string') return data;
  return data instanceof ArrayBuffer ? new TextDecoder().decode(data) : '';
}

async function jobLog(deps: HandlerDeps, at: Where, check: FailedCheck): Promise<string> {
  // An Actions check run is a job, with the same id. Other apps keep their logs elsewhere.
  if (check.app?.slug !== 'github-actions') return '';
  try {
    const res = await deps.octokit.request('GET /repos/{owner}/{repo}/actions/jobs/{job_id}/logs', { ...at, job_id: check.id });
    return failureLines(asText(res.data)) || '(the log is empty)';
  } catch (err) {
    deps.log(`ci: no log for ${check.name} (${err instanceof Error ? err.message : 'unknown'})`);
    return '(the log could not be read)';
  }
}

async function annotations(deps: HandlerDeps, at: Where, check: FailedCheck): Promise<string> {
  try {
    const res = await deps.octokit.request('GET /repos/{owner}/{repo}/check-runs/{check_run_id}/annotations', {
      ...at,
      check_run_id: check.id,
      per_page: MAX_ANNOTATIONS,
    });
    if (!Array.isArray(res.data)) return '';
    return res.data
      .map((a: unknown) => `- ${String(field(a, 'path') ?? '')}:${String(field(a, 'start_line') ?? '')} ${String(field(a, 'message') ?? '')}`.slice(0, 500))
      .join('\n');
  } catch (err) {
    deps.log(`ci: no annotations for ${check.name} (${err instanceof Error ? err.message : 'unknown'})`);
    return '';
  }
}

/** Everything GitHub knows about why one check failed. */
export async function describeFailure(deps: HandlerDeps, at: Where, check: FailedCheck): Promise<string> {
  const [log, notes] = await Promise.all([jobLog(deps, at, check), annotations(deps, at, check)]);
  return [
    `### ${check.name}`,
    check.output?.summary ?? '',
    (check.output?.text ?? '').slice(0, 4000),
    notes ? `Annotations:\n${notes}` : '',
    log ? `Log, up to the error:\n\`\`\`\n${log}\n\`\`\`` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}
