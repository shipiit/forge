import { promises as fs } from 'node:fs';
import path from 'node:path';
import { safeResolve } from './types.js';

/**
 * Where a workspace path really leads.
 *
 * `safeResolve` compares strings, and a string cannot tell a file from a
 * symlink. A pull request can commit a link to any path on the machine Forge
 * runs on, so every read or write of a checkout goes through here instead: the
 * path is followed first and judged by where it ends up.
 */

const LINK_LIMIT = 40;

function isMissing(err: unknown): boolean {
  return typeof err === 'object' && err !== null && Reflect.get(err, 'code') === 'ENOENT';
}

function isInside(root: string, abs: string): boolean {
  const rel = path.relative(root, abs);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/** Compared without case: macOS and Windows open `.GIT/config` as `.git/config`. */
function touchesGit(root: string, abs: string): boolean {
  return path.relative(root, abs).split(path.sep).some((part) => part.toLowerCase() === '.git');
}

/**
 * The real path of `abs`, which need not exist yet. A dangling link is followed
 * too: writing through one creates the file it points at.
 */
async function follow(abs: string, depth = 0): Promise<string> {
  if (depth > LINK_LIMIT) throw new Error(`Too many symbolic links: ${abs}`);
  try {
    return await fs.realpath(abs);
  } catch (err) {
    if (!isMissing(err)) throw err;
  }
  const parent = path.dirname(abs);
  if (parent === abs) return abs;
  const target = await fs.readlink(abs).catch(() => undefined);
  if (target !== undefined) return follow(path.resolve(await follow(parent, depth + 1), target), depth + 1);
  return path.join(await follow(parent, depth + 1), path.basename(abs));
}

/**
 * Resolve a workspace path for reading or writing, or throw.
 *
 * Refuses anything that ends outside the workspace, and git's own directory:
 * its config can carry credentials, and its hooks are programs git will run.
 */
export async function resolveInside(cwd: string, relPath: string): Promise<string> {
  const lexical = safeResolve(cwd, relPath);
  const root = await fs.realpath(path.resolve(cwd));
  const real = await follow(lexical);
  if (!isInside(root, real)) throw new Error(`Path escapes the workspace: ${relPath}`);
  if (touchesGit(path.resolve(cwd), lexical) || touchesGit(root, real)) {
    throw new Error(`Path is git metadata, which tools may not touch: ${relPath}`);
  }
  return real;
}

/** A checkout file's text, or undefined when it is missing, unreadable or leads outside. */
export async function readInside(cwd: string, relPath: string): Promise<string | undefined> {
  try {
    return await fs.readFile(await resolveInside(cwd, relPath), 'utf8');
  } catch {
    return undefined;
  }
}
