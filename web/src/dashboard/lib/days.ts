const MINUTE = 60_000;
const DAY = 86_400_000;

export interface DayOf<T> {
  key: string;
  name: string;
  rows: T[];
}

/** Rows that are newest first, by the reader's day. `offset` is what `Date.getTimezoneOffset()` gives. */
export function byDay<T extends { created_at: number }>(rows: readonly T[], now: number, offset: number): Array<DayOf<T>> {
  const local = (at: number): string => new Date(at - offset * MINUTE).toISOString().slice(0, 10);
  const today = local(now);
  const yesterday = local(now - DAY);
  const name = (day: string): string => {
    if (day === today) return 'Today';
    if (day === yesterday) return 'Yesterday';
    const year = day.slice(0, 4) === today.slice(0, 4) ? {} : ({ year: 'numeric' } as const);
    return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC', ...year });
  };
  const days = new Map<string, T[]>();
  for (const row of rows) {
    const day = local(row.created_at);
    days.set(day, [...(days.get(day) ?? []), row]);
  }
  return [...days].map(([key, found]) => ({ key, name: name(key), rows: found }));
}
