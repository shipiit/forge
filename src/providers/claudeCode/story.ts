import type { ContentPart, Msg } from '../types.js';
import type { ToolAnswer } from './toolServer.js';

type Said = { type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } };

const text = (t: string): Said => ({ type: 'text', text: t });

/** Parts of a user turn in the form Claude Code reads them. */
export function toSaid(parts: ContentPart[]): Said[] {
  return parts.flatMap((p): Said[] => {
    if (p.type === 'text') return [text(p.text)];
    if (p.type === 'image') return [{ type: 'image', source: { type: 'base64', media_type: p.mime, data: p.dataB64 } }];
    if (p.type === 'tool_result') return [text(`Result of call ${p.toolCallId}${p.isError ? ' (failed)' : ''}:\n${p.content}`)];
    if (p.type === 'tool_use') return [text(`Call ${p.id}: ${p.name}(${JSON.stringify(p.args)})`)];
    return [];
  });
}

/** A conversation begun elsewhere, as the first message of a new session. */
export function tellStory(messages: Msg[]): Said[] {
  const [first, ...rest] = messages;
  if (!first) return [];
  if (rest.length === 0) return toSaid(first.content);
  return [
    ...toSaid(first.content),
    text('You have already worked on this. What was said and done so far follows. Carry on from where it ends.'),
    ...rest.flatMap((m) => [text(m.role === 'assistant' ? 'You:' : 'Then:'), ...toSaid(m.content)]),
  ];
}

/**
 * The answers to the calls Claude Code is waiting on.
 *
 * A picture, or a note to the model, travels beside the results in Forge's own
 * messages. Here nothing can be said until the calls are answered, so each one
 * goes with the result before it.
 */
export function toAnswers(parts: ContentPart[], waiting: readonly string[]): Map<string, ToolAnswer> {
  const answers = new Map<string, ToolAnswer>(waiting.map((id) => [id, { content: [{ type: 'text', text: 'This call was not run.' }], isError: true }]));
  let last = waiting[0];
  for (const p of parts) {
    if (p.type === 'tool_result') {
      last = p.toolCallId;
      answers.set(last, { content: [{ type: 'text', text: p.content }], ...(p.isError ? { isError: true } : {}) });
      continue;
    }
    const beside = last === undefined ? undefined : answers.get(last);
    if (p.type === 'text') beside?.content.push({ type: 'text', text: p.text });
    if (p.type === 'image') beside?.content.push({ type: 'image', data: p.dataB64, mimeType: p.mime });
  }
  return answers;
}
