import type { ReactNode } from 'react';

/** One thing that is known about what a sheet shows. Goes in a `dl`. */
export const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="min-w-0">
    <dt className="text-[12.5px] text-muted">{label}</dt>
    <dd className="tnum mt-0.5 break-words text-[13.5px]">{children}</dd>
  </div>
);
