/**
 * Every question the dashboard asks, as SQL.
 *
 * Kept apart from the HTTP layer so each one can be tested against a real
 * database without a server, and so the shapes the UI renders are declared in
 * one place rather than assembled inline in a route.
 */
export * from './queries/attention.js';
export * from './queries/deliveries.js';
export * from './queries/findings.js';
export * from './queries/runs.js';
export * from './queries/tools.js';
export * from './queries/totals.js';
export { where, type Page, type Row, type Window } from './queries/window.js';
