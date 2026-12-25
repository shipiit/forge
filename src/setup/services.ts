import { promises as fs } from 'node:fs';
import path from 'node:path';
import { CURRENT_CLAUDE, latestClaude } from '../providers/claudeModels.js';
import { findClaude, INSTALL } from '../providers/claudeCode/program.js';
import type { ProviderId } from '../providers/types.js';
import { saveVertexCredential, validateServiceAccount } from '../setup.js';
import type { Terminal } from './wizard.js';

/** What the wizard knows about each service it offers, and what it asks for it. */

export interface Asked {
  terminal: Terminal;
  env: NodeJS.ProcessEnv;
  /** The folder being set up. */
  dir: string;
}

export interface Service {
  id: ProviderId;
  label: string;
  /** Asks what is needed and returns the variables to keep. */
  ask(on: Asked): Promise<Record<string, string>>;
}

/** A credential, typed unseen. Enter keeps one that is already set. */
async function secret({ terminal, env }: Asked, name: string, label: string): Promise<Record<string, string>> {
  for (;;) {
    const typed = (await terminal.ask(`${label}${env[name] ? ' (Enter keeps the one you have)' : ''}: `, { hidden: true })).trim();
    if (typed) return { [name]: typed };
    if (env[name]) return {};
    terminal.say('It is needed to go on. Paste it and press Enter; it is not shown.');
  }
}

async function choice({ terminal }: Asked, name: string, label: string, standard: string, read = (v: string) => v): Promise<Record<string, string>> {
  const typed = (await terminal.ask(`${label} [${standard}]: `)).trim();
  return { [name]: read(typed || standard) };
}

/** Kept only when it differs from the default, so that Forge's own default can move on with new releases. */
async function claudeModel(on: Asked, name: string): Promise<Record<string, string>> {
  const picked = await choice(on, name, `Model: ${Object.keys(CURRENT_CLAUDE).join(', ')}, or an id`, 'opus', latestClaude);
  return picked[name] === CURRENT_CLAUDE.opus ? {} : picked;
}

export const SERVICES: Service[] = [
  {
    id: 'claude-code',
    label: 'Claude, with your own Claude subscription (through Claude Code)',
    async ask(on) {
      on.terminal.say('This is for your own repositories: the token is yours alone. If other people start the runs, use an Anthropic API key.');
      const { problem } = findClaude(on.env);
      if (problem) on.terminal.say(`First install Claude Code, in another terminal:  ${INSTALL}`);
      on.terminal.say('Make a token there with:  claude setup-token');
      return { ...(await secret(on, 'CLAUDE_CODE_OAUTH_TOKEN', 'Paste the token')), ...(await claudeModel(on, 'FORGE_CLAUDE_CODE_MODEL')) };
    },
  },
  {
    id: 'anthropic',
    label: 'Claude, with an Anthropic API key',
    ask: async (on) => ({ ...(await secret(on, 'ANTHROPIC_API_KEY', 'Anthropic API key')), ...(await claudeModel(on, 'ANTHROPIC_MODEL')) }),
  },
  { id: 'openai', label: 'OpenAI', ask: async (on) => ({ ...(await secret(on, 'OPENAI_API_KEY', 'OpenAI API key')), ...(await choice(on, 'OPENAI_MODEL', 'Model', 'gpt-4o')) }) },
  { id: 'gemini', label: 'Gemini, with an API key', ask: async (on) => ({ ...(await secret(on, 'GEMINI_API_KEY', 'Gemini API key')), ...(await choice(on, 'GEMINI_MODEL', 'Model', 'gemini-2.5-pro')) }) },
  { id: 'vertex', label: 'Gemini, through Google Cloud (Vertex AI)', ask: askVertex },
  {
    id: 'bedrock',
    label: 'Open models on AWS Bedrock',
    async ask(on) {
      on.terminal.say('AWS credentials come from the usual places: the environment, ~/.aws or an IAM role.');
      return { ...(await choice(on, 'AWS_REGION', 'AWS region', 'us-east-1')), ...(await choice(on, 'BEDROCK_MODEL_ID', 'Model id', 'openai.gpt-oss-120b-1:0')) };
    },
  },
  { id: 'ollama', label: 'A model on this machine (Ollama)', ask: (on) => choice(on, 'OLLAMA_MODEL', 'Model', 'llama3.1') },
];

async function askVertex(on: Asked): Promise<Record<string, string>> {
  const { terminal, dir } = on;
  for (;;) {
    const file = (await terminal.ask('Path to the service-account JSON file: ')).trim();
    try {
      const json = await fs.readFile(path.resolve(dir, file), 'utf8');
      const { projectId } = validateServiceAccount(json);
      const saved = await saveVertexCredential(dir, json);
      return {
        VERTEX_PROJECT: projectId,
        GOOGLE_APPLICATION_CREDENTIALS: saved.path,
        ...(await choice(on, 'VERTEX_LOCATION', 'Location', 'us-central1')),
        ...(await choice(on, 'VERTEX_MODEL', 'Model', 'gemini-2.5-pro')),
      };
    } catch (err) {
      terminal.say(`That file cannot be used: ${err instanceof Error ? err.message : 'it could not be read'}`);
    }
  }
}
