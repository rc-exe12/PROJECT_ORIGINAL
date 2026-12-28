'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { wipe } from '@original/vault-crypto';
import { api, describeError } from '../lib/api';
import { normalizeCode } from '../lib/account';
import { passwordStep, unlockVault } from '../lib/vault';
import { Frame } from './Frame';
import { Button, Field, Notice, TextInput } from './ui';

/** The login page: the master password, then the authenticator code. The vault key exists only after both succeed. */
export function SignInScreen({
  notice,
  onUnlocked,
  onRecover,
}: {
  notice: string | null;
  onUnlocked: (vaultKey: CryptoKey) => void;
  onRecover: () => void;
}) {
  const [phase, setPhase] = useState<'password' | 'code'>('password');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [ticket, setTicket] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The master key waits here, in memory only, while the person types the authenticator code. */
  const masterKey = useRef<Uint8Array | null>(null);

  useEffect(() => {
    return () => {
      if (masterKey.current) wipe(masterKey.current);
      masterKey.current = null;
    };
  }, []);

  function forget() {
    if (masterKey.current) wipe(masterKey.current);
    masterKey.current = null;
  }

  function startOver() {
    forget();
    setTicket(null);
    setPhase('password');
    setCode('');
    setError(null);
  }

  /** Fetches the wrapped vault key for this session, unwraps it with the master key, and erases the master key. */
  async function unlock(key: Uint8Array): Promise<void> {
    try {
      const { wrappedVaultKey } = await api.wrappedKey();
      onUnlocked(await unlockVault(key, wrappedVaultKey));
    } catch (err) {
      await api.logout().catch(() => undefined);
      throw err;
    } finally {
      wipe(key);
    }
  }

  async function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    let key: Uint8Array | null = null;
    let waiting = false;
    try {
      const kdf = await api.kdf();
      const step = await passwordStep(password, kdf);
      key = step.masterKey;
      const result = await api.login(step.authVerifier);
      if (result.status === 'mfa_required') {
        masterKey.current = key;
        waiting = true;
        setTicket(result.ticket);
        setPhase('code');
        setCode('');
      } else {
        const done = key;
        key = null;
        await unlock(done);
      }
    } catch (err) {
      setError(describeError(err));
    } finally {
      if (!waiting && key) wipe(key);
      setPassword('');
      setBusy(false);
    }
  }

  async function submitCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const key = masterKey.current;
    if (!ticket || !key) {
      startOver();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.mfa(ticket, normalizeCode(code));
      masterKey.current = null;
      setTicket(null);
      await unlock(key);
    } catch (err) {
      setError(describeError(err));
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Frame title={phase === 'password' ? 'Sign in' : 'Enter your code'}>
      <div className="space-y-5">
        <p className="text-sm text-mist">Your vault stays on this computer.</p>
        {notice ? <Notice tone="info">{notice}</Notice> : null}
        {error ? <Notice tone="error">{error}</Notice> : null}
        {phase === 'password' ? (
          <form onSubmit={submitPassword} className="space-y-5">
            <Field label="Master password">
              <TextInput type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <Button type="submit" className="w-full" busy={busy}>
              Continue
            </Button>
          </form>
        ) : (
          <form onSubmit={submitCode} className="space-y-5">
            <p className="text-sm text-mist">Open your authenticator app and type the 6-digit code for ORIGINAL.</p>
            <Field label="Authenticator code">
              <TextInput inputMode="numeric" autoComplete="one-time-code" maxLength={7} required value={code} onChange={(e) => setCode(e.target.value)} />
            </Field>
            <div className="flex gap-3">
              <Button type="button" tone="quiet" className="flex-1" onClick={startOver}>
                Start again
              </Button>
              <Button type="submit" className="flex-1" busy={busy}>
                Sign in
              </Button>
            </div>
          </form>
        )}
        {phase === 'password' ? (
          <button type="button" onClick={onRecover} className="text-sm text-ember underline underline-offset-4">
            Forgot your master password? Use your recovery key
          </button>
        ) : null}
      </div>
    </Frame>
  );
}
