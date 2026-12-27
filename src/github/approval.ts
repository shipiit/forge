import { matchesPath } from '../util/paths.js';
import type { ReviewFinding } from './review.js';

/**
 * Whether a pull request may go in without a person having read it.
 *
 * A repository opts in, says how far it goes, and gets a check that reports the
 * answer. Only `mode: approve` turns that into a real approval. Everything
 * uncertain is a reason against.
 */
export interface ApprovalPolicy {
  mode: 'off' | 'check' | 'approve';
  /** Changed lines above which a person has to look. */
  maxLines: number;
  /** Only these files, when there are any. */
  paths: string[];
  /** Never these, besides the ones nobody can take off the list. */
  protectedPaths: string[];
  /** Stricter terms for some files, on top of the rest. Absent when the setting is. */
  rules?: ApprovalRule[];
  /** Asked of the model about a change nothing else speaks against. */
  questions?: ApprovalQuestions;
}

/** Every rule that covers a changed file applies, so one can only ask for more than another. */
export type ApprovalRule =
  | { paths: string[]; /** People who have to approve. */ people?: number; /** Changed lines in these files. */ maxLines?: number }
  | 'unreadable';

/** A person looks unless the answer to every one is no. */
export type ApprovalQuestions = string[] | 'unreadable';

const MAX_QUESTIONS = 10;
const MAX_QUESTION_LENGTH = 500;

export const NO_APPROVALS: ApprovalPolicy = { mode: 'off', maxLines: 200, paths: [], protectedPaths: [] };
const LINE_CEILING = 1000;

/** What decides who may merge, and what runs with the repository's secrets. */
const ALWAYS_PROTECTED = ['.github/**', '**/CODEOWNERS', 'CODEOWNERS', '.gitmodules', '**/.gitattributes', '.gitattributes'];

function parseRule(raw: unknown): ApprovalRule {
  if (typeof raw !== 'object' || raw === null) return 'unreadable';
  const paths: unknown = Reflect.get(raw, 'paths');
  const people: unknown = Reflect.get(raw, 'people');
  const lines: unknown = Reflect.get(raw, 'max_lines');
  const isGlob = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
  const isCount = (v: unknown): v is number | undefined => v === undefined || (Number.isInteger(v) && Number(v) >= 1);
  if (!Array.isArray(paths) || paths.length === 0 || !paths.every(isGlob)) return 'unreadable';
  if (!isCount(people) || !isCount(lines) || (people === undefined && lines === undefined)) return 'unreadable';
  return { paths, ...(people === undefined ? {} : { people }), ...(lines === undefined ? {} : { maxLines: lines }) };
}

function parseQuestions(raw: unknown): ApprovalQuestions {
  const isQuestion = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= MAX_QUESTION_LENGTH;
  return Array.isArray(raw) && raw.length <= MAX_QUESTIONS && raw.every(isQuestion) ? raw.map((q) => q.trim()) : 'unreadable';
}

/** Read `approvals:` from agent.yml. Anything but a mapping leaves it off. */
export function parseApprovals(raw: unknown): ApprovalPolicy {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return NO_APPROVALS;
  const get = (name: string): unknown => Reflect.get(raw, name);
  const globs = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v.trim() !== '') : []);
  const mode = get('mode');
  const lines = get('max_lines');
  const paths = globs(get('paths'));
  const rules = get('rules');
  const questions = get('questions');
  return {
    mode: mode === 'off' || mode === false ? 'off' : mode === 'approve' ? 'approve' : 'check',
    maxLines: typeof lines === 'number' && Number.isFinite(lines) ? Math.min(LINE_CEILING, Math.max(1, Math.trunc(lines))) : NO_APPROVALS.maxLines,
    // A limit that cannot be read has to stay a limit, so it matches nothing.
    paths: get('paths') !== undefined && paths.length === 0 ? ['\0'] : paths,
    protectedPaths: globs(get('protected')),
    ...(rules === undefined ? {} : { rules: Array.isArray(rules) ? rules.map(parseRule) : ['unreadable' as const] }),
    ...(questions === undefined ? {} : { questions: parseQuestions(questions) }),
  };
}

export interface ApprovalFacts {
  /** The whole pull request, whatever part of it was reviewed. */
  diff: string;
  findings: ReviewFinding[];
  /** Why the review did not finish. */
  incomplete?: string;
  /** Whether every changed file was reviewed, for everything. */
  whole: boolean;
  fork: boolean;
  draft: boolean;
  /** The author is a person who can push here. */
  authorTrusted: boolean;
  /** Forge wrote some of it, or that could not be ruled out. */
  ownWork: boolean;
  /** Files and folders that tell Forge how to review. */
  rulePaths: string[];
}

interface FileChange {
  /** Its name before and after, which differ when it moved. */
  names: string[];
  lines: number;
}

/**
 * The files a diff touches under both their names, and how many lines change.
 * `unreadable` is set when a file is listed without its content: a binary, a
 * pure rename or mode change, or a name git had to quote.
 */
function readDiff(diff: string): { files: FileChange[]; unreadable: boolean } {
  const files: FileChange[] = [];
  let unreadable = false;
  for (const section of diff.split(/^diff --git /m).slice(1)) {
    const hunks = section.search(/^@@ /m);
    // Only above the first hunk: an added line can look like a header.
    const header = hunks < 0 ? '' : section.slice(0, hunks);
    const from = /^--- (?:a\/(.+)|\/dev\/null)$/m.exec(header);
    const to = /^\+\+\+ (?:b\/(.+)|\/dev\/null)$/m.exec(header);
    if (!from || !to) {
      unreadable = true;
      continue;
    }
    const names = [from[1], to[1]].flatMap((name) => (name ? [name.trimEnd()] : []));
    files.push({ names: [...new Set(names)], lines: section.slice(hunks).match(/^[+-]/gm)?.length ?? 0 });
  }
  return { files, unreadable };
}

const linesIn = (files: FileChange[]): number => files.reduce((sum, f) => sum + f.lines, 0);
const covered = (paths: string[], files: FileChange[]): FileChange[] => files.filter((f) => f.names.some((name) => matchesPath(paths, name)));

/** How many people have to approve, whatever the review says. */
export function peopleNeeded(policy: ApprovalPolicy, diff: string): number {
  const { files, unreadable } = readDiff(diff);
  const asked = (policy.rules ?? []).flatMap((rule) => {
    if (rule === 'unreadable' || rule.people === undefined) return [];
    // A file whose name cannot be read may be one of those the rule is about.
    return unreadable || covered(rule.paths, files).length ? [rule.people] : [];
  });
  return Math.max(0, ...asked);
}

/** What the rules for some folders have against it, apart from the people they ask for. */
function brokenRules(rules: ApprovalRule[], files: FileChange[]): string[] {
  const over = rules.flatMap((rule) => {
    if (rule === 'unreadable' || rule.maxLines === undefined) return [];
    const lines = linesIn(covered(rule.paths, files));
    return lines > rule.maxLines ? [`it changes ${lines} lines in ${list(rule.paths)}, and the limit there is ${rule.maxLines}`] : [];
  });
  return rules.includes('unreadable') ? ['`approvals.rules` in `.github/agent.yml` has a rule that cannot be read', ...over] : over;
}

const list = (files: string[]): string =>
  files.slice(0, 5).map((f) => `\`${f.replace(/`/g, "'")}\``).join(', ') + (files.length > 5 ? ` and ${files.length - 5} more` : '');

/** Why a person has to look at it. Empty when nothing speaks against going without one. */
export function reasonsAgainst(policy: ApprovalPolicy, f: ApprovalFacts): string[] {
  const { files, unreadable } = readDiff(f.diff);
  const lines = linesIn(files);
  const all = [...new Set(files.flatMap((file) => file.names))];
  const locked = [...ALWAYS_PROTECTED, ...policy.protectedPaths, ...f.rulePaths.flatMap((p) => [p, `${p.replace(/\/$/, '')}/**`])];
  const isProtected = all.filter((file) => matchesPath(locked, file));
  const outside = policy.paths.length ? all.filter((file) => !matchesPath(policy.paths, file)) : [];
  const open = f.findings.filter((x) => !x.preExisting && x.severity !== 'info').length;
  return [
    files.length === 0 && !unreadable ? 'there is nothing in it to review' : '',
    f.incomplete ? `the review did not finish: ${f.incomplete}` : '',
    f.whole ? '' : 'only part of it was reviewed',
    open ? `it has ${open} open finding${open === 1 ? '' : 's'}` : '',
    f.fork ? 'it comes from a fork' : '',
    f.draft ? 'it is a draft' : '',
    f.authorTrusted ? '' : 'its author is not a person with write access here',
    f.ownWork ? 'Forge wrote part of it, and does not approve its own work' : '',
    unreadable ? 'it has a change that cannot be read in the diff, such as a binary file or a rename' : '',
    lines > policy.maxLines ? `it changes ${lines} lines, and the limit is ${policy.maxLines}` : '',
    isProtected.length ? `it changes protected files: ${list(isProtected)}` : '',
    outside.length ? `it changes files the policy does not cover: ${list(outside)}` : '',
    ...brokenRules(policy.rules ?? [], files),
  ].filter(Boolean);
}
