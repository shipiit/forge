import { stdin, stdout } from 'node:process';
import readline from 'node:readline/promises';
import { Writable } from 'node:stream';
import type { Terminal } from './wizard.js';

/** The person's own terminal. What they type for a hidden question is not echoed. */
export function openTerminal(): Terminal {
  let muted = false;
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!muted) stdout.write(chunk);
      done();
    },
  });
  const rl = readline.createInterface({ input: stdin, output, terminal: stdin.isTTY });
  return {
    say: (text) => { stdout.write(`${text}\n`); },
    async ask(question, opts) {
      if (!opts?.hidden) return rl.question(question);
      stdout.write(question);
      muted = true;
      try {
        return await rl.question('');
      } finally {
        muted = false;
        stdout.write('\n');
      }
    },
    close: () => rl.close(),
  };
}
