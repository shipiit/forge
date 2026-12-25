import {
  FINDING_LABEL,
  issueBody,
  issueTitle,
  labelsFor,
  rollupBody,
  rollupTitle,
  selectForIssues,
  trackedFingerprints,
} from '../findingIssues.js';
import type { ReviewFinding } from '../review.js';
import { DISPLAY, type HandlerDeps } from './deps.js';

/**
 * File issues for findings worth tracking.
 *
 * Skips anything an open issue already carries, so running an audit weekly does
 * not refile the same problems every week — the fastest way to make the feature
 * hated and switched off. Never throws: failing to open an issue must not lose
 * the report that was already posted.
 */
export async function fileFindingIssues(
  deps: HandlerDeps,
  args: { owner: string; repo: string; date: string; sourceUrl?: string },
  findings: ReviewFinding[],
): Promise<string> {
  const mode = deps.findingsToIssues ?? 'off';
  if (mode === 'off' || findings.length === 0) return '';
  if (!deps.octokit.rest.issues.create) return '';

  try {
    // What is already tracked? Best effort — if we cannot tell, we would rather
    // file nothing than file duplicates.
    let tracked = new Set<string>();
    try {
      const open = await deps.octokit.rest.issues.listForRepo?.({
        owner: args.owner,
        repo: args.repo,
        state: 'open',
        labels: FINDING_LABEL,
        per_page: 100,
      });
      tracked = trackedFingerprints((open?.data ?? []).map((i) => i.body ?? ''));
    } catch (err) {
      deps.log(`could not read existing finding issues, skipping issue creation: ${(err as Error).message}`);
      return '';
    }

    const selection = selectForIssues(findings, {
      minSeverity: deps.findingsMinSeverity ?? 'high',
      tracked,
      maxIssues: deps.findingsMaxIssues ?? 10,
    });
    if (selection.selected.length === 0) {
      deps.log(`no new findings to file (${selection.duplicates} already tracked)`);
      return selection.duplicates ? `\n\n<sub>All findings above the severity floor are already tracked.</sub>` : '';
    }

    const opened: string[] = [];
    if (mode === 'rollup') {
      const res = await deps.octokit.rest.issues.create({
        owner: args.owner,
        repo: args.repo,
        title: rollupTitle(DISPLAY, args.date, selection.selected.length),
        body: rollupBody(selection.selected, { displayName: DISPLAY, sourceUrl: args.sourceUrl, selection }),
        labels: [FINDING_LABEL],
      });
      opened.push(res.data.html_url);
      deps.run?.output('issue', {
        ref: String(res.data.number),
        url: res.data.html_url,
        title: rollupTitle(DISPLAY, args.date, selection.selected.length),
      });
    } else {
      for (const f of selection.selected) {
        const res = await deps.octokit.rest.issues.create({
          owner: args.owner,
          repo: args.repo,
          title: issueTitle(f, DISPLAY),
          body: issueBody(f, { displayName: DISPLAY, sourceUrl: args.sourceUrl }),
          labels: labelsFor(f),
        });
        opened.push(res.data.html_url);
        deps.run?.output('issue', { ref: String(res.data.number), url: res.data.html_url, title: issueTitle(f, DISPLAY) });
      }
    }

    deps.log(`filed ${opened.length} issue(s) for findings`);
    const list = opened.map((u) => `- ${u}`).join('\n');
    return `\n\n**Tracked as ${opened.length === 1 ? 'an issue' : 'issues'}**\n${list}`;
  } catch (err) {
    deps.log(`could not file finding issues: ${(err as Error).message}`);
    return '';
  }
}
