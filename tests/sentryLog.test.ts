import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Transform } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

// Probot's log printer asks for Sentry 8, and `overrides` in package.json gives it a newer major version.
const fromProbot = createRequire(createRequire(import.meta.url).resolve('probot'));
const printer: { getTransformStream(options: { sentryDsn?: string }): Transform } = fromProbot('@probot/pino');
const sentry: { flush(ms: number): Promise<boolean>; close(ms: number): Promise<boolean> } = createRequire(fromProbot.resolve('@probot/pino'))('@sentry/node');

const received: string[] = [];
const server = createServer((req, res) => {
  const parts: Buffer[] = [];
  req.on('data', (part: Buffer) => parts.push(part)).on('end', () => {
    const body = Buffer.concat(parts);
    received.push((req.headers['content-encoding'] === 'gzip' ? gunzipSync(body) : body).toString());
    res.end('{}');
  });
});

const print = async (options: { sentryDsn?: string }, level: number, msg: string): Promise<string> => {
  const stream = printer.getTransformStream(options);
  const err = level >= 50 ? { err: { type: 'Error', message: msg, stack: `Error: ${msg}` } } : {};
  stream.end(`${JSON.stringify({ level, time: 0, name: 'probot', msg, ...err })}\n`);
  let out = '';
  for await (const chunk of stream) out += String(chunk);
  return stripVTControlCharacters(out);
};
const dsn = (): string => `http://public@127.0.0.1:${(server.address() as AddressInfo).port}/1`;

beforeAll(() => new Promise<void>((done) => server.listen(0, '127.0.0.1', done)));
beforeEach(() => { received.length = 0; });
afterAll(async () => {
  await sentry.close(2000);
  await new Promise((done) => server.close(done));
});

it('only prints an error without a Sentry address', async () => {
  const out = await print({}, 50, 'kept here');
  expect(out).toContain('ERROR (probot): kept here');
  expect(out).not.toContain('sentryEventId');
});

it('reports an error to Sentry and prints the id it was given', async () => {
  expect(await print({ sentryDsn: dsn() }, 50, 'made-up failure')).toMatch(/sentryEventId: "[0-9a-f]{32}"/);
  await sentry.flush(2000);
  expect(received.join('\n')).toContain('made-up failure');
});

it('does not report an ordinary line', async () => {
  expect(await print({ sentryDsn: dsn() }, 30, 'all is well')).toContain('INFO (probot): all is well');
  await sentry.flush(2000);
  expect(received.join('\n')).not.toContain('all is well');
});
