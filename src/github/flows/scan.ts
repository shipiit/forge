import { collectFiles, runScanners, SCANNERS } from '../../scan/index.js';
import { blocking, renderScanReport } from '../../scan/report.js';
import { SCAN_CHECK } from '../checkrun.js';
import { realWorkspace } from '../workspace.js';
import { withLock } from './agentRun.js';
import { findScanComment } from './comments.js';
import { DISPLAY, type HandlerDeps } from './deps.js';

/**
 * Scan for committed credentials and misconfiguration, and report.
 *
 * No model call at any point, which is the feature: it is instant, it is free,
 * and it gives the same answer twice. Runs on demand with `/secrets`, and
 * before a merge when the repository asks for it.
 */
export function handleScan(
  deps: HandlerDeps,
  args: { owner: string; repo: string; issueNumber: number; ref: string; pullNumber?: number; baseSha?: string },
): Promise<void> {
  return withLock(`scan:${args.owner}/${args.repo}#${args.issueNumber}`, deps.log, () => doScan(deps, args));
}

/**
 * The findings that sit in files this pull request changed.
 *
 * Asked of the API rather than derived from a diff, because the scan works
 * from a clone and never had the diff in hand. A renamed or deleted file comes
 * back too; a finding cannot be in one, so the extra names cost nothing.
 *
 * When the touched set cannot be established — an Octokit surface without
 * `listFiles`, a permission the workflow was not granted, a network failure —
 * every finding is returned. That keeps the gate exactly as strict as it was
 * before this scoping existed. Guessing "nothing was touched" would turn one
 * failed API call into a green check on a pull request that adds a credential,
 * and a gate that fails open is worse than no gate.
 */
async function touchedPaths(
  deps: HandlerDeps,
  owner: string,
  repo: string,
  pullNumber: number,
): Promise<Set<string> | undefined> {
  const list = deps.octokit.rest.pulls?.listFiles;
  if (!list) return undefined;
  try {
    // Paginated: a large pull request past the first page would otherwise look
    // as though it touched nothing beyond file 30.
    const pages = await deps.octokit.paginate?.<{ filename: string }>(list, {
      owner,
      repo,
      pull_number: pullNumber,
      per_page: 100,
    });
    const files: { filename: string }[] =
      pages ?? (await list({ owner, repo, pull_number: pullNumber, per_page: 100 })).data;
    const touched = new Set(files.map((f) => f.filename.replace(/^\.\//, '')));
    // An empty pull request is not a reason to scan nothing in particular; let
    // it fall through to the whole tree rather than report a vacuous success.
    return touched.size > 0 ? touched : undefined;
  } catch (err) {
    deps.log(
      `scan: could not read the changed files (${err instanceof Error ? err.message : 'unknown'}); scanning the whole tree`,
    );
    return undefined;
  }
}

async function doScan(
  deps: HandlerDeps,
  args: { owner: string; repo: string; issueNumber: number; ref: string; pullNumber?: number; baseSha?: string },
): Promise<void> {
  const { octokit, token, log } = deps;
  const wsOps = deps.workspace ?? realWorkspace;

  // A scan of a pull request reads the pull request's code. `/secrets` arrives
  // naming the default branch, and scanning that while the check run lands on
  // the pull request's head would pass code nobody read.
  let pr: Awaited<ReturnType<typeof octokit.rest.pulls.get>> | undefined;
  if (args.pullNumber) {
    try {
      pr = await octokit.rest.pulls.get({ owner: args.owner, repo: args.repo, pull_number: args.pullNumber });
    } catch (err) {
      log(`scan: could not read pull request #${args.pullNumber} (${err instanceof Error ? err.message : 'unknown'}); not scanning`);
      return;
    }
  }
  const ws = await wsOps.clone(
    pr && args.pullNumber
      ? { owner: args.owner, repo: args.repo, ref: pr.data.base?.ref ?? args.ref, pull: args.pullNumber }
      : { owner: args.owner, repo: args.repo, ref: args.ref },
    token,
  );

  try {
    // A pull-request review scans the change; an audit scans everything.
    //
    // Reviewing a change against the whole repository reports the same
    // historic findings on every pull request anyone opens. The author reads a
    // list dominated by files they have never touched, concludes the tool is
    // talking about somebody else's problem, and stops reading — which costs
    // more than the historic findings were ever worth surfacing this way.
    //
    // The whole tree still gets scanned: on demand with `/secrets`, and on a
    // schedule. That is where a credential committed last year belongs, in a
    // report somebody reads once and acts on, rather than as noise attached to
    // an unrelated change.
    //
    // When the changed files cannot be established, this falls back to the
    // whole tree — the same failure direction as the gate. Scanning too much
    // is noise; scanning nothing is a green check that means nothing.
    const changed = args.pullNumber
      ? await touchedPaths(deps, args.owner, args.repo, args.pullNumber)
      : undefined;
    // Without the base a lockfile is judged whole, and every advisory already
    // on the default branch would land on this pull request.
    const base = args.baseSha ?? pr?.data.base?.sha;

    const files = await collectFiles(ws.dir, changed);
    const findings = await runScanners({ cwd: ws.dir, only: changed, base, ...(ws.remoteEnv ? { gitEnv: ws.remoteEnv } : {}) }, deps.scanners);
    deps.run?.findings(findings);
    log(
      `scan: ${findings.length} finding(s) across ${files.length} ${changed ? 'changed file(s)' : 'file(s)'}`,
    );

    const body = renderScanReport(findings, {
      displayName: DISPLAY,
      scope: changed ? 'the files this pull request changes' : 'the repository',
      filesScanned: files.length,
      repoUrl: `https://github.com/${args.owner}/${args.repo}`,
      ref: args.ref,
      scanners: (deps.scanners ?? SCANNERS).map((sc) => sc.name),
      blockAt: deps.scanBlockOn ?? 'high',
    });

    // One comment per pull request, rewritten in place.
    //
    // The scan runs on every push, and a scanner that leaves a fresh report
    // under every push is one people collapse and stop reading by the third
    // one. The marker is how the next run finds what this one wrote; editing
    // also means the report always describes the current head rather than
    // being surrounded by four stale versions of itself.
    const marked = `${body}\n\n<!-- forge-scan -->`;
    const existing = await findScanComment(octokit, args);
    const posted = existing
      ? await octokit.rest.issues.updateComment({
          owner: args.owner,
          repo: args.repo,
          comment_id: existing,
          body: marked,
        })
      : await octokit.rest.issues.createComment({
          owner: args.owner,
          repo: args.repo,
          issue_number: args.issueNumber,
          body: marked,
        });
    // updateComment is typed loosely on the narrow Octokit surface the tests
    // stub, so the URL is read defensively rather than asserted.
    const url = (posted as { data?: { html_url?: string } } | undefined)?.data?.html_url;
    if (url) deps.run?.output('comment', { url, title: 'security scan' });

    // A check run is what actually stops a merge, once it is required. Neutral
    // rather than failing when nothing blocks, so a clean scan never nags.
    //
    // The scan reads the whole tree, and the report says so — a credential
    // committed last year is still leaked, and hiding it because today's diff
    // did not touch it would be the wrong report. The gate is a different
    // question: it asks whether *this* change may merge. Scoping it to the
    // files the pull request touched is what makes enabling the scanner
    // survivable. Whole-tree blocking means the first pull request after
    // switching it on cannot merge until somebody clears every historic
    // finding, and what people do at that point is turn the scanner off.
    //
    // The rest still appear in the comment, under their own heading, so the
    // debt stays visible without holding a README change hostage.
    if (pr && octokit.rest.checks?.create) {
      try {
        const stop = blocking(findings, deps.scanBlockOn ?? 'high');
        await octokit.rest.checks.create({
          owner: args.owner,
          repo: args.repo,
          head_sha: pr.data.head.sha,
          name: `${DISPLAY} — security scan`,
          external_id: `${SCAN_CHECK}${args.pullNumber}`,
          status: 'completed',
          conclusion: stop.length ? 'failure' : 'success',
          output: {
            title: stop.length
              ? `${stop.length} finding(s) in the files this pull request changed`
              : changed
                ? `Nothing found in the ${files.length} file(s) this pull request changes`
                : 'No credentials, misconfiguration or code findings',
            summary: body.slice(0, 60_000),
          },
        });
      } catch (err) {
        // A check run needs a permission the workflow may not have been given.
        log(`scan: could not publish a check run (${err instanceof Error ? err.message : 'unknown'})`);
      }
    }
  } finally {
    await ws.cleanup();
  }
}
