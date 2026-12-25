/**
 * A call to GitHub's `repository_dispatch` API, which is how a system that is
 * not GitHub starts a routine. Only a token that can write to the repository
 * may make one, so the caller is trusted to start it. What it passes along,
 * such as the text of an alert, is not trusted. No I/O.
 */

/** The `event_type` that names a routine. Any other belongs to somebody else, or to a routine that lists it. */
export const ROUTINE_EVENT = 'forge-routine';

const MAX_DATA = 20_000;

export interface Dispatch {
  eventType: string;
  /** What the caller asked for by name. Empty when it named nothing. */
  routine: string;
  /** The issue or pull request to answer on. */
  issueNumber?: number;
  /** What the caller passed along, for the agent to read as data. */
  data: string;
}

export function readDispatch(payload: unknown): Dispatch {
  const sent = field(payload, 'client_payload');
  const { routine, issue, text, ...rest }: Record<string, unknown> = typeof sent === 'object' && sent !== null ? { ...sent } : {};
  const eventType = field(payload, 'action');
  const data = typeof text === 'string' ? text : Object.keys(rest).length ? JSON.stringify(rest, null, 2) : '';
  return {
    eventType: typeof eventType === 'string' ? eventType : '',
    routine: typeof routine === 'string' ? routine.trim() : '',
    ...(typeof issue === 'number' && Number.isInteger(issue) && issue > 0 ? { issueNumber: issue } : {}),
    data: data.slice(0, MAX_DATA),
  };
}

function field(v: unknown, key: string): unknown {
  return typeof v === 'object' && v !== null ? Reflect.get(v, key) : undefined;
}
