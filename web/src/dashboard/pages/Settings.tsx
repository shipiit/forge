import { useState, type FormEvent } from 'react';
import { fmtAgo, fmtWhen } from '../../lib/format';
import { useSession } from '../hooks/session';
import { useApi } from '../hooks/useApi';
import { call, messageOf, saveToken } from '../lib/api';
import { actionName, deviceName } from '../lib/names';
import { Page } from '../shell/Page';
import type { AuditEvent, Session } from '../types';
import { Tag } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { Empty, Panel, Shown } from '../ui/Panel';
import { Segmented } from '../ui/Segmented';

/** The server's rule too (`MIN_PASSWORD_LENGTH`). It has the last word. */
const MIN_LENGTH = 12;

function Password({ onChanged }: { onChanged: () => void }) {
  const [form, setForm] = useState({ current: '', next: '', again: '' });
  const [state, setState] = useState<{ busy?: boolean; done?: boolean; error?: string; tried?: boolean }>({});
  const short = form.next.length < MIN_LENGTH ? `At least ${MIN_LENGTH} characters.` : undefined;
  const differs = form.again !== form.next ? 'The two are not the same.' : undefined;
  const put = (key: keyof typeof form) => ({ value: form[key], onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }) });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (short || differs) return setState({ tried: true });
    setState({ busy: true });
    try {
      const { token } = await call<{ token?: string }>('account/password', { body: { current: form.current, next: form.next } });
      if (token) saveToken(token);
      setForm({ current: '', next: '', again: '' });
      setState({ done: true });
      onChanged();
    } catch (err) {
      setState({ error: messageOf(err) });
    }
  };
  return (
    <form onSubmit={submit} className="grid max-w-[360px] gap-4">
      <Field label="Current password" type="password" required autoComplete="current-password" {...put('current')} />
      <Field label="New password" type="password" required autoComplete="new-password" hint={`At least ${MIN_LENGTH} characters.`} error={state.tried ? short : undefined} {...put('next')} />
      <Field label="New password again" type="password" required autoComplete="new-password" error={state.tried ? differs : undefined} {...put('again')} />
      {state.error && <p role="alert" className="text-[13px] text-bad">{state.error}</p>}
      {state.done && <p role="status" className="text-[13px] text-ok">Changed. Every other session was signed out.</p>}
      <Button type="submit" look="primary" disabled={Boolean(state.busy)} className="justify-self-start">{state.busy ? 'Changing…' : 'Change password'}</Button>
    </form>
  );
}

function Sessions({ of }: { of: ReturnType<typeof useApi<Session[]>> }) {
  const [error, setError] = useState<string>();
  const end = async (body: { id?: string }) => {
    setError(undefined);
    try {
      await call('account/sessions/revoke', { body });
      of.retry();
    } catch (err) {
      setError(messageOf(err));
    }
  };
  return (
    <Panel title="Where you are signed in" note="A session ends after 12 hours without use, and after 7 days in any case." action={(of.data?.length ?? 0) > 1 ? <Button look="danger" onClick={() => void end({})}>Sign out everywhere else</Button> : undefined} flush>
      {error && <p role="alert" className="px-4 pb-3 text-[13px] text-bad">{error}</p>}
      <Shown of={of}>
        {(all) => (
          <ul className="border-t border-line/[0.08]">
            {all.map((s) => (
              <li key={s.id} className="flex items-center gap-3 border-b border-line/[0.06] px-4 py-2.5 last:border-0">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px]" title={s.user_agent}>{deviceName(s.user_agent)}</p>
                  <p className="mt-0.5 text-[12.5px] text-muted">Signed in {fmtWhen(s.created_at)}, last used {fmtAgo(s.last_seen)}</p>
                </div>
                {s.current ? <Tag>This one</Tag> : <Button onClick={() => void end({ id: s.id })}>End</Button>}
              </li>
            ))}
          </ul>
        )}
      </Shown>
    </Panel>
  );
}

function Account() {
  const sessions = useApi<Session[]>('account/sessions');
  const activity = useApi<AuditEvent[]>('account/activity');
  return (
    <>
      <Sessions of={sessions} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Password">
          <Password onChanged={sessions.retry} />
        </Panel>
        <Panel title="Your recent activity" note="Something here that was not you? Change your password." flush>
          <Shown of={activity} isEmpty={(a) => a.length === 0} empty={<Empty title="Nothing yet" />}>
            {(all) => (
              <ul className="max-h-[320px] overflow-y-auto border-t border-line/[0.08]" tabIndex={0} aria-label="Your recent activity">
                {all.map((e, i) => (
                  <li key={i} className="flex items-baseline justify-between gap-3 border-b border-line/[0.06] px-4 py-2 text-[13px] last:border-0">
                    <span className={e.action === 'login_failed' ? 'text-bad' : ''}>{actionName(e.action)}</span>
                    <time dateTime={new Date(e.at).toISOString()} className="shrink-0 text-muted">{fmtWhen(e.at)}</time>
                  </li>
                ))}
              </ul>
            )}
          </Shown>
        </Panel>
      </div>
    </>
  );
}

export function Settings() {
  const { who, theme, setTheme } = useSession();
  return (
    <Page title="Settings">
      <Panel title="Appearance" action={<Segmented label="Theme" options={[{ value: 'system', label: 'Same as system' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} value={theme} onChange={setTheme} />}>
        <p className="text-[13px] text-muted">Remembered in this browser.</p>
      </Panel>
      {who.username ? (
        <Account />
      ) : (
        <Panel title="Signed in with the shared token">
          <p className="max-w-prose text-[13.5px] leading-relaxed text-muted">
            It never expires and says nothing about who used it. For people, make accounts on the server with <code className="rounded bg-line/[0.08] px-1 py-0.5 font-mono text-[12.5px]">forge dashboard:user add</code>.
          </p>
        </Panel>
      )}
    </Page>
  );
}
