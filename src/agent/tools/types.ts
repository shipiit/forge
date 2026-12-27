import { lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';
import type { ContentPart, ToolSpec } from '../../providers/types.js';

/** Scans written content for risky patterns; see agent/tools/security.ts. */
export interface SecurityScannerLike {
  scan(filePath: string, content: string): Array<{ rule: string; reminder: string }>;
  format(hits: Array<{ rule: string; reminder: string }>): string;
}

/** Runtime context handed to every tool invocation. */
export interface ToolContext {
  /** Absolute path to the workspace root. All tool file access is confined here. */
  cwd: string;
  /** Whether the active model accepts images (gates `read_image`). */
  supportsVision: boolean;
  /**
   * Optional per-run security scanner. When present, every write is checked and
   * any hit is appended to the tool result so the agent self-corrects.
   */
  security?: SecurityScannerLike;
}

/** Append security warnings to a write tool's result message. */
export function withSecurityNotes(ctx: ToolContext, relPath: string, content: string, message: string): string {
  if (!ctx.security) return message;
  const hits = ctx.security.scan(relPath, content);
  return message + ctx.security.format(hits);
}

/** A tool the agent can call. `run` returns content parts appended as a tool_result. */
export interface Tool {
  spec: ToolSpec;
  run(args: Record<string, unknown>, ctx: ToolContext): Promise<ContentPart[]>;
}

/** Convenience: wrap a string as a single text content part. */
export function textPart(text: string): ContentPart[] {
  return [{ type: 'text', text }];
}

function isOutside(rel: string): boolean {
  return rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
}

/**
 * Real path of `abs`, allowing its last components not to exist yet (a file about
 * to be written): the nearest existing ancestor is resolved and the rest appended.
 * Returns null for a dangling symlink, whose target cannot be checked.
 */
function realpathAllowingMissing(abs: string): string | null {
  const missing: string[] = [];
  let cur = abs;
  for (;;) {
    try {
      return path.join(realpathSync(cur), ...missing);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      // The name exists but does not resolve: a symlink to a missing target.
      // Writing through it would create the target, wherever it points.
      if (lstatSync(cur, { throwIfNoEntry: false })) return null;
      const parent = path.dirname(cur);
      if (parent === cur) throw err;
      missing.unshift(path.basename(cur));
      cur = parent;
    }
  }
}

/**
 * Resolve a user-supplied relative path against the workspace root and refuse any
 * path that escapes it, lexically (`../`, absolute paths) or through a symlink
 * (a checked-out PR can contain `docs/notes.md -> /proc/self/environ`).
 * Returns the resolved real path, so the caller acts on what was checked.
 */
export function safeResolve(cwd: string, relPath: string): string {
  const root = path.resolve(cwd);
  const abs = path.resolve(root, relPath);
  if (isOutside(path.relative(root, abs))) {
    throw new Error(`Path escapes the workspace: ${relPath}`);
  }
  const real = realpathAllowingMissing(abs);
  if (real === null || isOutside(path.relative(realpathSync(root), real))) {
    throw new Error(`Path escapes the workspace through a symlink: ${relPath}`);
  }
  return real;
}
