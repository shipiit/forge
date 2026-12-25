import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Route, Routes } from 'react-router-dom';
import './dashboard.css';
import { RefreshContext, useRefresh } from './hooks/refresh';
import { SessionContext } from './hooks/session';
import { RootContext } from './hooks/useLinks';
import { useTheme } from './hooks/useTheme';
import { messageOf, signOut, start, whenSignedOut, whoAmI, type Who } from './lib/api';
import { Delivered } from './pages/Delivered';
import { Findings } from './pages/Findings';
import { Overview } from './pages/Overview';
import { Run } from './pages/Run';
import { Runs } from './pages/Runs';
import { Settings } from './pages/Settings';
import { SignIn } from './pages/SignIn';
import { Spend } from './pages/Spend';
import { Tools } from './pages/Tools';
import { Shell } from './shell/Shell';
import { Empty, Problem } from './ui/Panel';

type Gate = { at: 'asking' } | { at: 'unreachable'; message: string } | { at: 'door'; accounts: boolean; notice?: string } | { at: 'in'; who: Who; accounts: boolean };

start();

function Inside() {
  const refresh = useRefresh();
  return (
    <RefreshContext.Provider value={refresh}>
      <Shell>
        <Routes>
          <Route index element={<Overview />} />
          <Route path="runs" element={<Runs />} />
          <Route path="runs/:id" element={<Run />} />
          <Route path="findings" element={<Findings />} />
          <Route path="delivered" element={<Delivered />} />
          <Route path="spend" element={<Spend />} />
          <Route path="tools" element={<Tools />} />
          <Route path="settings" element={<Settings />} />
          {/* Before the pages were split up, this was one of them. */}
          <Route path="events" element={<Spend />} />
          <Route path="*" element={<Empty title="There is no such page"><Link to="." className="underline">Go to the overview</Link></Empty>} />
        </Routes>
      </Shell>
    </RefreshContext.Provider>
  );
}

/** The dashboard. `root` is where it starts inside the site around it, if there is one. */
export function DashboardApp({ root = '' }: { root?: string }) {
  const [gate, setGate] = useState<Gate>({ at: 'asking' });
  const { theme, setTheme } = useTheme();

  const ask = useCallback(() => {
    whoAmI().then(
      ({ who, accounts }) => setGate(who ? { at: 'in', who, accounts } : { at: 'door', accounts }),
      (err: unknown) => setGate({ at: 'unreachable', message: messageOf(err) }),
    );
  }, []);
  useEffect(() => {
    whenSignedOut(() => setGate((g) => (g.at === 'in' ? { at: 'door', accounts: g.accounts, notice: 'Your session has ended. Sign in to go on.' } : g)));
    ask();
  }, [ask]);

  const who = gate.at === 'in' ? gate.who : undefined;
  const session = useMemo(
    () => ({
      who: who ?? {},
      theme,
      setTheme,
      signOut: () => void signOut().catch(() => undefined).then(ask),
    }),
    [who, theme, setTheme, ask],
  );

  return (
    <div className="fd">
      <RootContext.Provider value={root}>
        <SessionContext.Provider value={session}>
          {gate.at === 'unreachable' && (
            <div className="mx-auto max-w-md pt-[20vh]">
              <Problem message={gate.message} onRetry={ask} />
            </div>
          )}
          {gate.at === 'door' && <SignIn accounts={gate.accounts} notice={gate.notice} onDone={ask} />}
          {gate.at === 'in' && <Inside />}
        </SessionContext.Provider>
      </RootContext.Provider>
    </div>
  );
}
