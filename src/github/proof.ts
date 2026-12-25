import { readInside } from '../agent/tools/jail.js';
import { closingBracket } from './readFindings.js';
import type { ReviewFinding } from './review.js';

/** Files that, added to the checkout, make `command` fail with the change and pass without it. */
export interface Proof {
  command: string;
  files: Array<{ path: string; content: string }>;
  /** The end of what the command printed when it failed. */
  output?: string;
}

const MAX_FILES = 5;
const MAX_COMMAND = 300;

const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();

/**
 * Compare the code each finding quotes with the file it names.
 *
 * A quote that is not there is the cheapest sign of an invented finding. It is
 * marked rather than dropped: the problem can be real and the quote sloppy.
 */
export async function checkQuotes(dir: string, findings: ReviewFinding[]): Promise<ReviewFinding[]> {
  const files = new Map<string, string>();
  const out: ReviewFinding[] = [];
  for (const f of findings) {
    const quote = squash(f.evidence ?? '');
    if (!quote) {
      out.push(f);
      continue;
    }
    const text = files.get(f.file) ?? squash((await readInside(dir, f.file)) ?? '');
    files.set(f.file, text);
    // Copied out of the diff, a line still has its marker.
    const plain = squash((f.evidence ?? '').replace(/^\+/gm, ''));
    out.push(text.includes(quote) || (plain !== '' && text.includes(plain)) ? f : { ...f, misquoted: true });
  }
  return out;
}

/**
 * Whether two exit codes show that the change causes the problem.
 *
 * It has to fail with the change and pass without it. A command that could not
 * start (126, 127) or was killed (128 and up, or no code) failed at running,
 * which says nothing about the code.
 */
export function provesIt(withChange: number | undefined, without: number | undefined): boolean {
  return withChange !== undefined && withChange > 0 && withChange < 126 && without === 0;
}

/** The command and files a model says reproduce a finding, or undefined when it has none. */
export function readReproduction(text: string): { command: string; files: string[] } | undefined {
  for (let at = text.lastIndexOf('{'); at >= 0; at = at > 0 ? text.lastIndexOf('{', at - 1) : -1) {
    const end = closingBracket(text, at);
    if (end < 0) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text.slice(at, end));
    } catch {
      continue;
    }
    if (typeof parsed !== 'object' || parsed === null) continue;
    const command: unknown = Reflect.get(parsed, 'command');
    const files: unknown = Reflect.get(parsed, 'files');
    // One plain line, because it is shown as one for people to copy.
    if (typeof command !== 'string' || !command.trim() || command.length > MAX_COMMAND || /[`\r\n]/.test(command)) return undefined;
    if (!Array.isArray(files) || files.length === 0 || files.length > MAX_FILES) return undefined;
    const paths = files.filter((f): f is string => typeof f === 'string' && f !== '' && !/[`\r\n]/.test(f));
    return paths.length === files.length ? { command: command.trim(), files: paths } : undefined;
  }
  return undefined;
}

/** A code block nothing inside it can close. */
function fenced(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}\n${text.replace(/\n$/, '')}\n${fence}`;
}

/** What a finding's comment says about its evidence; empty when there is nothing to say. */
export function renderEvidence(f: Pick<ReviewFinding, 'proof' | 'misquoted'>): string {
  if (f.proof) {
    const files = f.proof.files.map((file) => `**\`${file.path}\`**\n\n${fenced(file.content)}`);
    const output = f.proof.output ? [`**Output with this change**\n\n${fenced(f.proof.output)}`] : [];
    return (
      `\n\n🧪 **Reproduced:** \`${f.proof.command}\` fails with this change and passes without it.` +
      `\n\n<details><summary>How to run it</summary>\n\n${[...files, ...output].join('\n\n')}\n\n</details>`
    );
  }
  return f.misquoted ? '\n\n⚠️ The code this finding quotes is not in the file, so check it before acting on it.' : '';
}
