import type { ServerResponse } from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import type { ApiOptions } from './apiOptions.js';
import type { Identity } from './apiAuth.js';
import { audit } from './audit.js';
import { csv } from './csv.js';
import { json, type Headers } from './http.js';
import { int, oneOf, required, text, windowFrom } from './params.js';
import * as q from './queries.js';

const inflate = promisify(gunzip);
const MAX_ARTIFACT_BYTES = 64 * 1024 * 1024;
const MAX_EXPORT = 10_000;

const RUN_COLUMNS = [
  'id', 'started_at', 'ended_at', 'status', 'owner', 'repo', 'flow', 'trigger', 'actor', 'pr_number', 'issue_number', 'provider', 'model',
  'iterations', 'input_tokens', 'output_tokens', 'cache_read', 'usd', 'usd_uncached', 'findings', 'error', 'result_url',
];
const FINDING_COLUMNS = ['id', 'run_id', 'started_at', 'severity', 'lens', 'category', 'title', 'file', 'line', 'owner', 'repo', 'pr_number', 'pre_existing', 'posted_inline'];

const findingFilter = (url: URL): q.FindingFilter => {
  const all = {
    severity: oneOf(url, 'severity', q.SEVERITIES),
    lens: text(url, 'lens'),
    category: text(url, 'category'),
    file: text(url, 'file'),
    fresh: url.searchParams.get('fresh') === '1' || undefined,
  };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined));
};

/** Answers that are one query each. */
function read(db: ApiOptions['db'], route: string, url: URL, now: number): unknown {
  const w = windowFrom(url);
  const limit = w.limit ?? 50;
  const offset = int(url, 'offset', 0, Number.MAX_SAFE_INTEGER) ?? 0;
  const by = url.searchParams.get('by') ?? undefined;
  switch (route) {
    case '/api/summary':
      return q.summary(db, w, now);
    case '/api/attention':
      return q.attention(db, w, now);
    case '/api/daily':
      return q.daily(db, w, now);
    case '/api/series':
      return q.series(db, by, w, now);
    case '/api/breakdown':
      return q.breakdown(db, by ?? 'flow', w, now);
    case '/api/facets':
      return q.facets(db, now);
    case '/api/tools':
      return q.toolStats(db, w, now);
    case '/api/tools/trend':
      return q.toolTrend(db, w, now);
    case '/api/tools/series':
      return q.toolSeries(db, w, now);
    case '/api/tools/uses':
      return q.toolUses(db, w, required(url, 'name'), now);
    case '/api/tools/problems': {
      const name = text(url, 'name');
      return q.toolProblems(db, { ...w, ...(name ? { name } : {}) }, now);
    }
    case '/api/tools/errors': {
      const name = text(url, 'name');
      return q.toolErrors(db, { ...w, ...(name ? { name } : {}) }, now);
    }
    case '/api/findings':
      return q.findingStats(db, w, now);
    case '/api/findings/trend':
      return q.findingTrend(db, w, now);
    case '/api/findings/list':
      return q.findingsList(db, { ...w, ...findingFilter(url), offset }, now);
    case '/api/findings/search':
      return q.findingsPage(db, w, findingFilter(url), { limit, offset, sort: oneOf(url, 'sort', ['severity', 'newest']) ?? 'newest' }, now);
    case '/api/findings/groups':
      return q.findingGroups(db, by ?? 'category', w, findingFilter(url), now);
    case '/api/findings/detail':
      return q.findingDetail(db, url.searchParams.get('id') ?? '') ?? null;
    case '/api/runs':
      return q.runs(db, w, now);
    case '/api/runs/search':
      return q.runsPage(db, w, { limit, offset, sort: oneOf(url, 'sort', q.RUN_SORTS) ?? 'started', dir: oneOf(url, 'dir', ['asc', 'desc']) ?? 'desc' }, now);
    case '/api/outputs':
    case '/api/outputs/search': {
      const kind = text(url, 'kind');
      const page = q.outputsPage(db, w, { limit: w.limit ?? (route === '/api/outputs' ? 100 : 50), offset, ...(kind ? { kind } : {}) }, now);
      return route === '/api/outputs' ? page.rows : page;
    }
    case '/api/outputs/summary':
      return q.outputSummary(db, w, now);
    case '/api/outputs/series':
      return q.outputSeries(db, w, now);
    case '/api/outputs/groups':
      return q.outputGroups(db, by ?? 'repository', w, now);
    case '/api/outputs/kinds':
      return q.outputKinds(db, w, now);
    default: {
      const run = /^\/api\/runs\/([\w-]+)$/.exec(route)?.[1];
      return run ? (q.runDetail(db, run) ?? null) : undefined;
    }
  }
}

/** Everything the dashboard reads. False when the path is not one of these. */
export async function dataRoutes(opts: ApiOptions, who: Identity, route: string, url: URL, res: ServerResponse, headers: Headers): Promise<boolean> {
  const { db } = opts;
  const now = (opts.now ?? Date.now)();
  const actor = who.as === 'user' ? who.username : '(shared token)';

  const artifact = /^\/api\/artifacts\/([\w-]+)$/.exec(route)?.[1];
  if (artifact) {
    // By id, with the path read out of the database. A path from the query
    // string would be a directory traversal waiting to happen.
    const found = q.artifactPath(db, artifact);
    if (!found) return json(res, 404, { error: 'no such artifact' }, headers);
    const body = await inflate(await fs.readFile(path.join(opts.artifactDir, found.path)), { maxOutputLength: MAX_ARTIFACT_BYTES });
    audit(db, now, actor, 'artifact_opened', `${found.kind} ${artifact}`);
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...headers });
    res.end(body.toString('utf8'));
    return true;
  }

  const file = /^\/api\/export\/(runs|findings)\.csv$/.exec(route)?.[1];
  if (file) {
    const w = windowFrom(url);
    const out =
      file === 'runs'
        ? csv(q.runsPage(db, w, { limit: MAX_EXPORT }, now).rows, RUN_COLUMNS)
        : csv(exportFindings(opts, url, now), FINDING_COLUMNS);
    audit(db, now, actor, 'exported', file);
    res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="forge-${file}.csv"`, 'cache-control': 'no-store', ...headers });
    res.end(out);
    return true;
  }

  const answer = read(db, route, url, now);
  if (answer === undefined) return false;
  return answer === null ? json(res, 404, { error: 'not found' }, headers) : json(res, 200, answer, headers);
}

function exportFindings(opts: ApiOptions, url: URL, now: number): q.Row[] {
  const rows: q.Row[] = [];
  for (;;) {
    const page = q.findingsPage(opts.db, windowFrom(url), findingFilter(url), { limit: 500, offset: rows.length, sort: 'severity' }, now);
    rows.push(...page.rows);
    if (page.rows.length === 0 || rows.length >= Math.min(page.total, MAX_EXPORT)) return rows;
  }
}
