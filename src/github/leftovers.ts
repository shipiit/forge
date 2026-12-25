import { promises as fs } from 'node:fs';
import path from 'node:path';
import { gitEnv, safeGit } from './gitSafe.js';

/** Every file git would show as part of the project, tracked or new, ignored ones left out. */
async function visibleFiles(dir: string): Promise<string[]> {
  const out = await safeGit(gitEnv({ dir }), dir).raw(['ls-files', '-co', '--exclude-standard', '-z']);
  return out.split('\0').filter(Boolean);
}

function foldersOf(file: string): string[] {
  const parts = file.split('/').slice(0, -1);
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
}

const literal = (file: string): string => `/${file.replace(/[\\*?[\]\s]/g, '\\$&')}`;

/**
 * Do something that may litter the checkout, such as installing packages or
 * running tests, and keep the files it creates out of the commit that follows.
 *
 * A project that never had a lockfile, or does not ignore `node_modules`, would
 * otherwise get them in a pull request about something else. They go in git's
 * own private ignore list, so they stay on disk for the next step.
 */
export async function ignoringLeftovers<T>(dir: string, run: () => Promise<T>): Promise<T> {
  const isRepo = await fs.lstat(path.join(dir, '.git')).then((s) => s.isDirectory(), () => false);
  if (!isRepo) return run();
  const before = await visibleFiles(dir);
  const result = await run();
  const files = new Set(before);
  const folders = new Set(before.flatMap(foldersOf));
  const created = (await visibleFiles(dir)).filter((f) => !files.has(f));
  // One line for a whole new folder: a line per file of `node_modules` would make git crawl.
  const lines = new Set(
    created.map((f) => {
      const folder = foldersOf(f).find((d) => !folders.has(d));
      return folder === undefined ? literal(f) : `${literal(folder)}/`;
    }),
  );
  if (lines.size > 0) {
    await fs.mkdir(path.join(dir, '.git', 'info'), { recursive: true });
    await fs.appendFile(path.join(dir, '.git', 'info', 'exclude'), `\n${[...lines].join('\n')}\n`);
  }
  return result;
}
