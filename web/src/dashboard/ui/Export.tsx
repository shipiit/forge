import { Download } from 'lucide-react';
import { useState } from 'react';
import { download, messageOf } from '../lib/api';
import type { Query } from '../lib/filters';
import { Button } from './Button';

/** Everything the filters match, not only the page on screen. */
export function Export({ of, query }: { of: 'runs' | 'findings'; query: Query }) {
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const save = async () => {
    setState({ busy: true });
    try {
      await download(`export/${of}.csv`, `forge-${of}.csv`, query);
      setState({ busy: false });
    } catch (err) {
      setState({ busy: false, error: messageOf(err) });
    }
  };
  return (
    <span className="flex items-center gap-2">
      {state.error && <span role="alert" className="text-[12.5px] text-bad">{state.error}</span>}
      <Button disabled={state.busy} onClick={save}>
        <Download aria-hidden className="h-3.5 w-3.5" /> {state.busy ? 'Exporting…' : 'Export CSV'}
      </Button>
    </span>
  );
}
