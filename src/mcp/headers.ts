/**
 * Copying tool parameters into HTTP headers, which a server can ask for with
 * `x-mcp-header` in a tool's schema and a client must then do.
 */

interface MirroredParam {
  header: string;
  path: string[];
}

const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const PRIMITIVE = new Set(['string', 'integer', 'boolean']);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The parameters a schema wants mirrored. Throws where the specification has the client refuse the tool. */
export function mirroredParams(schema: unknown): MirroredParam[] {
  const found: MirroredParam[] = [];
  const names = new Set<string>();
  /** `path` is undefined once the way there is more than a chain of `properties`. */
  const walk = (node: unknown, path: string[] | undefined): void => {
    if (Array.isArray(node)) return node.forEach((n) => walk(n, undefined));
    if (!isRecord(node)) return;
    const header = node['x-mcp-header'];
    if (header !== undefined) {
      if (typeof header !== 'string' || !TOKEN.test(header)) throw new Error('an x-mcp-header is not a header name');
      if (!path?.length || typeof node.type !== 'string' || !PRIMITIVE.has(node.type)) throw new Error('an x-mcp-header is on something that cannot be a header');
      if (names.has(header.toLowerCase())) throw new Error('two x-mcp-header values are the same');
      names.add(header.toLowerCase());
      found.push({ header: `Mcp-Param-${header}`, path });
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'properties' && isRecord(value)) for (const [name, child] of Object.entries(value)) walk(child, path && [...path, name]);
      else if (key !== 'default' && key !== 'const' && key !== 'enum' && key !== 'examples') walk(value, undefined);
    }
  };
  walk(schema, []);
  return found;
}

/** A value as a header may carry it: plain when it is safe, and marked base64 when it is not. */
export function encodeHeader(value: string): string {
  const plain = /^[\x21-\x7e](?:[\x20-\x7e\t]*[\x21-\x7e])?$/.test(value) && !/^=\?base64\?.*\?=$/.test(value);
  return plain ? value : `=?base64?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}

export function paramHeaders(params: MirroredParam[], args: Record<string, unknown>): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const { header, path } of params) {
    const value = path.reduce<unknown>((at, key) => (isRecord(at) && Object.hasOwn(at, key) ? at[key] : undefined), args);
    if (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') headers[header] = encodeHeader(String(value));
  }
  return headers;
}
