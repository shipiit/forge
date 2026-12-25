import { promises as fs } from 'node:fs';
import path from 'node:path';
import { resolveInside } from '../agent/tools/jail.js';

/**
 * Repository instruction files, the way Claude Code reads them.
 *
 * Two kinds, with deliberately different weight:
 *
 * - **Project context** (`FORGE.md`, `.github/FORGE.md`, `AGENTS.md`) — shared
 *   conventions used by every flow. In review, a newly introduced violation is a
 *   *nit*, not a blocker.
 * - **Review instructions** (`REVIEW.md`) — review-only, injected as the highest
 *   priority block so it overrides the default review guidance. A line that is
 *   only `@path` brings in that file, from the root one and one level deep. A
 *   folder can have its own, which covers the files under it.
 *
 * Both are capped: a long instruction file dilutes the rules that matter, and an
 * unbounded one would blow out the context of every single call.
 */

/** Files read as general project context, in priority order. */
export const PROJECT_CONTEXT_FILES = ['FORGE.md', '.github/FORGE.md', 'AGENTS.md'];

/** Review-only instruction file. */
export const REVIEW_INSTRUCTIONS_FILE = 'REVIEW.md';

/**
 * Security-only guidance, in priority order.
 *
 * The companion to `.forge/security-patterns.json`: those are deterministic
 * string and regex rules, this is the threat model in prose. A regex cannot
 * express "every route under /admin must check the role first", and a paragraph
 * cannot be matched cheaply on every edit — so both exist, and they do
 * different jobs.
 *
 * Additive only. A rule here saying to ignore a vulnerability class does not
 * suppress those findings; guidance widens what gets checked, it never narrows
 * the built-in floor.
 */
export const SECURITY_GUIDANCE_FILES = [
  '.forge/security-guidance.md',
  '.github/forge/security-guidance.md',
];

/** Combined cap for project context, matching Claude Code's 8 KB guidance budget. */
export const MAX_CONTEXT_BYTES = 8 * 1024;

/** Cap for review instructions on their own. */
export const MAX_REVIEW_BYTES = 8 * 1024;

/** What the root REVIEW.md may bring in, on top of its own size. */
const MAX_INCLUDES = 8;
const MAX_INCLUDED_BYTES = 16 * 1024;

export interface RepoInstructions {
  /** Concatenated project context, empty when no file is present. */
  projectContext: string;
  /** Review-only instructions, empty when REVIEW.md is absent. */
  reviewInstructions: string;
  /** Security-only guidance, empty when no guidance file is present. */
  securityGuidance: string;
  /** Which files were actually found (repo-relative), for logging. */
  found: string[];
}

async function readCapped(dir: string, rel: string, cap: number): Promise<string | null> {
  try {
    const body = await fs.readFile(await resolveInside(dir, rel), 'utf8');
    const trimmed = body.trim();
    if (!trimmed) return null;
    return trimmed.length > cap ? `${trimmed.slice(0, cap)}\n\n… (truncated at ${cap} bytes)` : trimmed;
  } catch {
    return null;
  }
}

/** Replaces each line that is only `@path` with that file. A line that names no file stays as it is. */
async function withIncludes(dir: string, rules: string): Promise<string> {
  let left = MAX_INCLUDES;
  let budget = MAX_INCLUDED_BYTES;
  const out: string[] = [];
  for (const line of rules.split('\n')) {
    const rel = /^\s*(?:[-*]\s+)?@(\S+)\s*$/.exec(line)?.[1];
    const body = rel && left > 0 && budget > 0 ? await readCapped(dir, rel, budget) : null;
    if (body === null) {
      out.push(line);
      continue;
    }
    left--;
    budget -= body.length;
    out.push(`--- ${rel} ---`, body, `--- end of ${rel} ---`);
  }
  return out.join('\n');
}

/** Every REVIEW.md that covers a changed file: the root's, then each folder's above it, outermost first. */
export function reviewRulePaths(changed: readonly string[]): string[] {
  const folders = new Set<string>();
  for (const file of changed) {
    const parts = file.split('/').slice(0, -1);
    parts.forEach((_, i) => folders.add(parts.slice(0, i + 1).join('/')));
  }
  const depth = (folder: string) => folder.split('/').length;
  const nested = [...folders].sort((a, b) => depth(a) - depth(b) || a.localeCompare(b));
  return [REVIEW_INSTRUCTIONS_FILE, ...nested.map((folder) => `${folder}/${REVIEW_INSTRUCTIONS_FILE}`)];
}

/** Read every instruction file present in the workspace. `changed` brings in the REVIEW.md of those files' folders. Never throws. */
export async function loadRepoInstructions(cwd: string, changed: readonly string[] = []): Promise<RepoInstructions> {
  const found: string[] = [];
  const parts: string[] = [];
  let budget = MAX_CONTEXT_BYTES;

  for (const rel of PROJECT_CONTEXT_FILES) {
    if (budget <= 0) break;
    const body = await readCapped(cwd, rel, budget);
    if (body === null) continue;
    found.push(rel);
    parts.push(`--- ${rel} ---\n${body}`);
    budget -= body.length;
  }

  const rules: string[] = [];
  let reviewBudget = MAX_REVIEW_BYTES;
  for (const rel of reviewRulePaths(changed)) {
    if (reviewBudget <= 0) break;
    const body = await readCapped(cwd, rel, reviewBudget);
    if (body === null) continue;
    found.push(rel);
    reviewBudget -= body.length;
    const folder = path.posix.dirname(rel);
    rules.push(folder === '.' ? await withIncludes(cwd, body) : `## These apply only to files under \`${folder}/\`, and win over the rules above for them\n\n${body}`);
  }

  let securityGuidance = '';
  for (const rel of SECURITY_GUIDANCE_FILES) {
    const body = await readCapped(cwd, rel, MAX_REVIEW_BYTES);
    if (body === null) continue;
    found.push(rel);
    securityGuidance = body;
    break;
  }

  return {
    projectContext: parts.join('\n\n'),
    reviewInstructions: rules.join('\n\n'),
    securityGuidance,
    found,
  };
}

/**
 * Render project context as a prompt block. Used by every flow so the agent
 * follows the repo's own standards instead of generic defaults.
 */
export function renderProjectContextBlock(instructions: RepoInstructions): string {
  if (!instructions.projectContext) return '';
  return (
    `# Project conventions (from this repository)\n\n` +
    `Follow these when reading, changing, or reviewing this codebase. They come from the ` +
    `repository itself and take precedence over your general habits.\n\n` +
    instructions.projectContext
  );
}

/**
 * Build the system prompt for a review, layering repo instructions over the base
 * prompt. REVIEW.md goes LAST and is labelled highest priority, because that is
 * what makes it override the default guidance rather than blend into it.
 */
export function composeReviewSystemPrompt(base: string, instructions: RepoInstructions): string {
  let out = base;
  if (instructions.projectContext) {
    out +=
      `\n\n# Repository conventions\n\n` +
      `The project documents the conventions below. A change that NEWLY VIOLATES one of them is a ` +
      `"nit" severity finding — report it, but do not treat it as blocking. If a change makes one of ` +
      `these statements out of date, say the documentation needs updating.\n\n` +
      instructions.projectContext;
  }
  if (instructions.securityGuidance) {
    out +=
      `\n\n# Security guidance from this repository\n\n` +
      `The maintainers wrote the threat model below. Check for these on top of your standard ` +
      `vulnerability classes — it ADDS to what you look for and never removes anything, so a ` +
      `built-in class stays in scope even if this text does not mention it.\n\n` +
      instructions.securityGuidance;
  }
  if (instructions.reviewInstructions) {
    out +=
      `\n\n# HIGHEST PRIORITY — review instructions from REVIEW.md\n\n` +
      `The repository maintainers wrote the block below specifically to control this review. It ` +
      `overrides the default review guidance above wherever the two disagree — including what counts ` +
      `as each severity, what to skip, and how many findings to report.\n\n` +
      instructions.reviewInstructions;
  }
  return out;
}
