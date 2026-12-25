import { useState, type FormEvent } from 'react';
import { assetUrl, isRemote, messageOf, saveServerUrl, serverUrl, signIn, signInWithToken } from '../lib/api';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { Segmented } from '../ui/Segmented';

/** The way in. Accounts are for people; the shared token is for a server that has none, or for scripts. */
export function SignIn({ accounts, onDone, notice }: { accounts: boolean; onDone: () => void; notice?: string | undefined }) {
  const [way, setWay] = useState<'account' | 'token'>(accounts || isRemote ? 'account' : 'token');
  const [server, setServer] = useState(serverUrl());
  const [name, setName] = useState('');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      if (isRemote) saveServerUrl(server);
      await (way === 'account' ? signIn(name, secret) : signInWithToken(secret));
      onDone();
    } catch (err) {
      setError(messageOf(err));
      setSecret('');
      setBusy(false);
    }
  };

  return (
    <main className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-[360px]">
        <img src={assetUrl('logo.png')} alt="" width={36} height={36} className="mb-5 rounded-lg" />
        <h1 className="text-[22px] font-semibold tracking-tight">Sign in to ShipIT Forge</h1>
        <p className="mb-6 mt-1.5 text-[13.5px] text-muted">{notice ?? 'See what the agent did, what it found and what it cost.'}</p>
        {(accounts || isRemote) && (
          <div className="mb-5">
            <Segmented
              label="How to sign in"
              options={[
                { value: 'account', label: 'Account' },
                { value: 'token', label: 'Access token' },
              ]}
              value={way}
              onChange={(v) => {
                setWay(v);
                setSecret('');
                setError(undefined);
              }}
            />
          </div>
        )}
        <form onSubmit={submit} className="grid gap-4">
          {isRemote && <Field label="Address of your agent" type="url" required placeholder="https://forge.example.com/usage" value={server} onChange={(e) => setServer(e.target.value)} />}
          {way === 'account' && <Field label="Username" required autoFocus autoComplete="username" autoCapitalize="none" spellCheck={false} value={name} onChange={(e) => setName(e.target.value)} />}
          <Field
            key={way}
            label={way === 'account' ? 'Password' : 'Access token'}
            type="password"
            required
            autoComplete={way === 'account' ? 'current-password' : 'off'}
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            {...(way === 'token' ? { hint: 'FORGE_DASHBOARD_TOKEN on the server. Kept until this tab is closed.' } : {})}
          />
          {error && <p role="alert" className="text-[13px] text-bad">{error}</p>}
          <Button type="submit" look="primary" disabled={busy} className="h-9">
            {busy ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>
        <p className="mt-6 text-[12.5px] leading-relaxed text-muted">
          Accounts are made on the server, with <code className="rounded bg-line/[0.08] px-1 py-0.5 font-mono text-[12px]">forge dashboard:user add</code>.
        </p>
      </div>
    </main>
  );
}
