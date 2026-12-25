import { useCallback, type ReactNode } from 'react';
import { Stacked } from '../charts/Stacked';
import { useApi } from '../hooks/useApi';
import { useView } from '../hooks/useView';
import { draw, drawResults } from '../lib/draw';
import type { Measure, Series, SeriesRow } from '../lib/series';
import { Empty, Panel, Shown } from '../ui/Panel';

/** One measure over the chosen range, optionally split by a dimension. */
export function TimeChart({ title, note, action, measure, by, name, format, height }: { title: string; note?: ReactNode; action?: ReactNode; measure: Measure; by?: string; name: (key: string) => string; format: (n: number) => string; height?: number }) {
  const { query } = useView();
  const rows = useApi<SeriesRow[]>('series', by ? { ...query, by } : query);
  // `name` is a new function on every render and never changes what it answers.
  const drawn = useCallback((s: readonly Series[]) => (by === 'status' ? drawResults(s, name) : draw(by ?? '', s, name)), [by]);
  return (
    <Panel title={title} note={note} action={action}>
      <Shown of={rows} lines={6} isEmpty={(r) => r.length === 0} empty={<Empty title="Nothing in this range" />}>
        {(r) => <Stacked label={title} rows={r} measure={measure} draw={drawn} format={format} counted={measure !== 'usd'} {...(height ? { height } : {})} />}
      </Shown>
    </Panel>
  );
}
