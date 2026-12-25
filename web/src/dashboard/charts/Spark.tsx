/** How something went over the range, small enough for a table row. The numbers are in the row and its details. */
export function Spark({ values, bad }: { values: readonly number[]; bad?: readonly number[] }) {
  const top = Math.max(1, ...values);
  const step = 96 / Math.max(1, values.length);
  return (
    <svg aria-hidden width={96} height={24} className="block">
      {values.map((v, i) => {
        const h = v ? Math.max(1.5, (v / top) * 24) : 0;
        const failed = Math.min(h, ((bad?.[i] ?? 0) / top) * 24);
        return (
          <g key={i}>
            <rect x={i * step} y={24 - h} width={Math.max(1, step - 1)} height={h} fill="rgb(var(--s0))" />
            {failed > 0 && <rect x={i * step} y={24 - Math.max(1.5, failed)} width={Math.max(1, step - 1)} height={Math.max(1.5, failed)} fill="rgb(var(--bad))" />}
          </g>
        );
      })}
    </svg>
  );
}
