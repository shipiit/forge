/** Names people read, for names the agent stores. */

const FLOWS: Record<string, string> = {
  analyze: 'Diagnose issue',
  fix: 'Fix issue',
  review: 'Review',
  followup: 'Follow-up',
  mention: 'Mention',
  audit: 'Audit',
  ci: 'Fix CI',
  history: 'Change history',
  routine: 'Routine',
  steward: 'Steward',
  release: 'Release notes',
};
export const flowName = (flow: string): string => FLOWS[flow] ?? flow;

const TRIGGERS: Record<string, string> = {
  'issue_comment.created': 'with a comment',
  'pull_request_review_comment.created': 'with a comment on a line',
  'pull_request.opened': 'by opening the pull request',
  'pull_request.synchronize': 'by pushing to the pull request',
  'pull_request.ready_for_review': 'by marking the pull request ready',
  'issues.opened': 'by opening the issue',
  'issues.labeled': 'by adding a label',
  // The Action records the event without its action, and the command line records the command.
  issue_comment: 'with a comment',
  pull_request_review_comment: 'with a comment on a line',
  pull_request: 'through the pull request',
  issues: 'through the issue',
  schedule: 'on a schedule',
  workflow_dispatch: 'by starting the workflow',
  'forge run': 'from the command line',
  'forge fix': 'from the command line',
};
/** What set a run off, to follow a person's name. The event as GitHub calls it, when we have no words for it. */
export const triggerName = (trigger: string): string => TRIGGERS[trigger] ?? `through ${trigger}`;

const OUTPUTS: Record<string, string> = { commit: 'Commit', pull_request: 'Pull request', issue: 'Issue', comment: 'Comment', branch: 'Branch', file: 'File', release: 'Release' };
export const outputName = (kind: string): string => OUTPUTS[kind] ?? kind;

const ACTIONS: Record<string, string> = {
  login: 'Signed in',
  login_failed: 'Failed sign-in',
  logout: 'Signed out',
  password_changed: 'Password changed',
  session_ended: 'Session ended',
  artifact_opened: 'Opened a stored file',
  exported: 'Exported data',
};
export const actionName = (action: string): string => ACTIONS[action] ?? action;

export const runName = (id: string): string => `run_${id.slice(-8)}`;

/** A browser and a system, out of what a browser calls itself. */
export function deviceName(userAgent: string): string {
  const browser = /Edg\//.test(userAgent) ? 'Edge' : /Firefox\//.test(userAgent) ? 'Firefox' : /Chrome\//.test(userAgent) ? 'Chrome' : /Safari\//.test(userAgent) ? 'Safari' : '';
  const system = /iPhone|iPad/.test(userAgent) ? 'iOS' : /Android/.test(userAgent) ? 'Android' : /Mac OS X/.test(userAgent) ? 'macOS' : /Windows/.test(userAgent) ? 'Windows' : /Linux/.test(userAgent) ? 'Linux' : '';
  return [browser, system].filter(Boolean).join(' on ') || userAgent.slice(0, 40) || 'Unknown device';
}
