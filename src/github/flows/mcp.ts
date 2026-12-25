import type { Tool } from '../../agent/tools/types.js';
import { serversFor } from '../../mcp/servers.js';
import { connectMcp } from '../../mcp/tools.js';
import type { HandlerDeps } from './deps.js';

/**
 * Do something with the tools of the MCP servers this repository asked for.
 *
 * Only for work a person with write access started. A review or a first look at
 * an issue answers whoever opened it, and gets no way to reach other systems.
 */
export async function withMcp<T>(
  deps: HandlerDeps,
  at: { owner: string; repo: string },
  wanted: string[] | undefined,
  use: (tools: Tool[]) => Promise<T>,
): Promise<T> {
  const servers = wanted?.length ? serversFor(deps.mcp?.servers ?? [], wanted, `${at.owner}/${at.repo}`, deps.log) : [];
  if (servers.length === 0) return use([]);
  const mcp = await connectMcp(servers, deps.log);
  // An allowlist that leaves these out means them too, whatever else the flow offers.
  const { allowed = [], disallowed = [] } = deps.toolSelection ?? {};
  const permitted = (name: string) => (allowed.length === 0 || allowed.includes(name)) && !disallowed.includes(name);
  try {
    return await use(mcp.tools.filter((t) => permitted(t.spec.name)));
  } finally {
    await mcp.close();
  }
}
