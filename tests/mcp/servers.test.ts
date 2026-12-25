import { describe, it, expect } from 'vitest';
import { parseMcpServers, serversFor } from '../../src/mcp/servers.js';

const env = { LINEAR_TOKEN: 'lin_api_1234567890' };
const good = { linear: { url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer ${LINEAR_TOKEN}' }, tools: ['get_issue'], repos: ['shipiit/*'] } };
const parse = (servers: unknown, opts = {}) => parseMcpServers(JSON.stringify(servers), { env, shared: true, ...opts });
const without = (key: string) => ({ linear: Object.fromEntries(Object.entries(good.linear).filter(([k]) => k !== key)) });

describe('the servers an operator defines', () => {
  it('are none when nothing is set', () => expect(parseMcpServers(undefined, { env, shared: true })).toEqual({ servers: [], problems: [] }));

  it('take their credentials from the environment', () => {
    expect(parse(good)).toEqual({ problems: [], servers: [{ name: 'linear', url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer lin_api_1234567890' }, tools: ['get_issue'], repos: ['shipiit/*'] }] });
  });

  it('can be written as YAML', () => {
    const yaml = 'docs:\n  url: https://d.example.com/mcp\n  tools: [search]\n  repos: ["o/r"]\n';
    expect(parseMcpServers(yaml, { env, shared: true }).servers[0]).toMatchObject({ name: 'docs', tools: ['search'], headers: {} });
  });

  it.each<[string, unknown, RegExp]>([
    ['plain http to another machine', { linear: { ...good.linear, url: 'http://mcp.example.com/mcp' } }, /https/],
    ['a password in the address', { linear: { ...good.linear, url: 'https://u:p@mcp.example.com/mcp' } }, /address/],
    ['no address', without('url'), /url/],
    ['no list of tools', without('tools'), /tools/],
    ['every tool', { linear: { ...good.linear, tools: ['*'] } }, /tools/],
    ['no repositories, on an App many can install', without('repos'), /repos/],
    ['a credential written out', { linear: { ...good.linear, headers: { Authorization: 'Bearer lin_api_abcdefghij' } } }, /environment/],
    ['a variable that is not set', { linear: { ...good.linear, headers: { Authorization: 'Bearer ${NOPE_TOKEN}' } } }, /NOPE_TOKEN is not set/],
    ['a variable Forge would not know to redact', { linear: { ...good.linear, headers: { Authorization: 'Bearer ${LINEAR}' } } }, /LINEAR.*name/],
    ['a header that would break the request', { linear: { ...good.linear, headers: { 'Mcp-Method': 'x' } } }, /Mcp-Method/],
    ['a name that cannot be a tool name', { 'a b': good.linear }, /a b/],
    ['something that is not a mapping', ['x'], /mapping/],
  ])('are refused with %s, and the reason holds no credential', (_what, servers, why) => {
    const { servers: ok, problems } = parse(servers);
    expect(ok).toEqual([]);
    expect(problems.join()).toMatch(why);
    expect(problems.join()).not.toContain('lin_api');
  });

  it('are refused when they cannot be read at all', () => expect(parseMcpServers('{', { env, shared: true }).problems).toHaveLength(1));
  it('do not need a list of repositories in a workflow, which has only one', () => expect(parse(without('repos'), { shared: false }).problems).toEqual([]));
  it('may be on this machine', () => expect(parse({ local: { ...good.linear, url: 'http://127.0.0.1:9/mcp' } }).problems).toEqual([]));
});

describe('the servers a repository gets', () => {
  const { servers } = parse({ ...good, open: { ...good.linear, repos: ['*/*'] } });
  const names = (wanted: string[], repo: string, log: string[] = []) => serversFor(servers, wanted, repo, (m) => log.push(m)).map((s) => s.name);
  it('are the ones it names and is allowed to use', () => {
    expect(names(['linear'], 'shipiit/forge')).toEqual(['linear']);
    expect(names([], 'shipiit/forge')).toEqual([]);
    expect(names(['LINEAR', 'open'], 'eve/x')).toEqual(['open']);
  });
  it('are missed out loud', () => {
    const log: string[] = [];
    names(['linear', 'nope'], 'eve/x', log);
    expect(log).toHaveLength(2);
  });
  it('are not matched by part of a name', () => expect(names(['linear'], 'shipiit-evil/forge')).toEqual([]));
});
