import { useMemo } from 'react';
import { useView } from '../hooks/useView';
import { bucketsFor, pivot, type Counted, type Series } from '../lib/series';
import { BarChart, Legend, type DrawnSeries } from './BarChart';

/** Rows from the server as bars over the chosen range. `draw` gives each part its name and colour, and must not be made anew on every render. */
export function Stacked<M extends string>({ label, rows, measure, draw, format, counted, height }: { label: string; rows: ReadonlyArray<Counted & Record<M, number>>; measure: M; draw: (series: readonly Series[]) => DrawnSeries[]; format: (n: number) => string; counted?: boolean; height?: number }) {
  const { filters } = useView();
  const { buckets, series } = useMemo(() => {
    const over = bucketsFor(rows, filters.days, Date.now(), -new Date().getTimezoneOffset());
    return { buckets: over, series: draw(pivot(rows, over, measure)) };
  }, [rows, filters.days, measure, draw]);
  return (
    <>
      <BarChart label={label} buckets={buckets} series={series} format={format} {...(counted ? { counted } : {})} {...(height ? { height } : {})} />
      {series.length > 1 && <Legend series={series} format={format} />}
    </>
  );
}
