import { useState } from 'react';
import { fmtNum } from '../../../lib/format';
import { RankBars } from '../../charts/RankBars';
import { useApi } from '../../hooks/useApi';
import { useLinks } from '../../hooks/useLinks';
import { useView } from '../../hooks/useView';
import { flowName } from '../../lib/names';
import { Empty, Panel, Shown } from '../../ui/Panel';
import { Segmented } from '../../ui/Segmented';

const SPLITS = [
  { value: 'repository', label: 'Repository' },
  { value: 'flow', label: 'Work' },
  { value: 'actor', label: 'Person' },
] as const;
type Split = (typeof SPLITS)[number]['value'];
const SHOWN = 6;

export function WhereItWent() {
  const { query } = useView();
  const link = useLinks();
  const [by, setBy] = useState<Split>('repository');
  const groups = useApi<Array<{ key: string; n: number }>>('outputs/groups', { ...query, by });
  return (
    <Panel title="Where it comes from" action={<Segmented label="Split by" options={SPLITS} value={by} onChange={setBy} />}>
      <Shown of={groups} lines={6} isEmpty={(g) => g.length === 0} empty={<Empty title="Nothing in this range" />}>
        {(all) => {
          const rest = all.slice(SHOWN).reduce((n, g) => n + g.n, 0);
          return (
            <RankBars
              rows={[
                ...all.slice(0, SHOWN).map((g) => ({ key: g.key, name: by === 'flow' ? flowName(g.key) : g.key, value: g.n, shown: fmtNum(g.n), to: link('/delivered', { [by === 'repository' ? 'repo' : by]: g.key }) })),
                ...(rest ? [{ key: 'rest', name: `${all.length - SHOWN} more`, value: rest, shown: fmtNum(rest) }] : []),
              ]}
            />
          );
        }}
      </Shown>
    </Panel>
  );
}
