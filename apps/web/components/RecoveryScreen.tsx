'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { wipe } from '@original/vault-crypto';
import { ApiFailure, api, describeError, type NewEnrollment } from '../lib/api';
import { normalizeCode, prepareRecovery, type RecoveryPreparation } from '../lib/account';
import { adoptVaultKey, groupSecret, passwordProblem } from '../lib/vault';
import { Frame } from './Frame';
import { Button, Field, Notice, Textarea, TextInput } from './ui';

type Stage = 'form' | 'recovery-key' | 'authenticator';

/**
 * Recovery when the master password is forgotten. The recovery key proves ownership and opens the vault key in
 * this browser. A new password, a new recovery key and a new authenticator then replace the old ones.
 */
export function RecoveryScreen({
  onRecovered,
  onCancel,
}: {
  onRecovered: (vaultKey: CryptoKey) => void;
  onCancel: () => void;
}) {
  const [stage, setStage] = useState<Stage>('form');
  const [recoveryText, setRecoveryText] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [prep, setPrep] = useState<RecoveryPreparation | null>(null);
  const [enrolment, setEnrolment] = useState<NewEnrollment | null>(null);
  const [saved, setSaved] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The recovered vault key waits here, in memory only, until the new authenticator is confirmed. */
  const pending = useRef<RecoveryPreparation | null>(null);

  useEffect(() => {
    return () => {
      if (pending.current) wipe(pending.current.vaultKey);
      pending.current = null;
    };
  }, []);

  function cancel() {
    if (pending.current) wipe(pending.current.vaultKey);
    pending.current = null;
    onCancel();
  }

  function startOver(message: string) {
    if (pending.current) wipe(pending.current.vaultKey);
    pending.current = null;
    setPrep(null);
    setEnrolment(null);
    setSaved(false);
    setCode('');
    setStage('form');
    setError(message);
  }

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const problem = passwordProblem(password);
    if (problem) {
      setError(problem);
      return;
    }
    if (password !== confirm) {
      setError('The two passwords do not match.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const next = await prepareRecovery(api, recoveryText.trim(), password);
      pending.current = next;
      setPrep(next);
      setPassword('');
      setConfirm('');
      setStage('recovery-key');
    } catch (err) {
      setError(
        err instanceof ApiFailure
          ? err.message
          : 'That recovery key could not be read. Check it for typing mistakes, and check that ORIGINAL is running.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function beginAuthenticator() {
    if (!prep) return;
    setBusy(true);
    setError(null);
    try {
      const started = await api.recoveryBegin(prep.recoveryProof, prep.payload);
      setEnrolment(started);
      setStage('authenticator');
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function finish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enrolment || !pending.current) return;
    setBusy(true);
    setError(null);
    try {
      await api.recoveryComplete(enrolment.enrollmentId, normalizeCode(code));
      const key = await adoptVaultKey(pending.current.vaultKey);
      pending.current = null;
      onRecovered(key);
    } catch (err) {
      if (err instanceof ApiFailure && (err.status === 410 || err.status === 429)) {
        startOver(err.message);
      } else {
        setError(describeError(err));
        setCode('');
      }
    } finally {
      setBusy(false);
    }
  }

  if (stage === 'recovery-key' && prep) {
    return (
      <Frame title="Save your new recovery key">
        <div className="space-y-5">
          <Notice tone="info">
            This replaces the recovery key you used. Save it now, because it is shown only once.
          </Notice>
          <p className="break-all rounded-lg border border-line bg-ink p-4 font-mono text-sm leading-7 text-paper">{prep.newRecoveryKey}</p>
          <label className="flex items-start gap-3 text-sm text-paper/90">
            <input type="checkbox" className="mt-1 size-4 accent-ember" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
            <span>I have saved the new recovery key somewhere safe.</span>
          </label>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <div className="flex gap-3">
            <Button tone="quiet" className="flex-1" onClick={cancel}>
              Cancel
            </Button>
            <Button className="flex-1" disabled={!saved} busy={busy} onClick={() => void beginAuthenticator()}>
              Continue
            </Button>
          </div>
        </div>
      </Frame>
    );
  }

  if (stage === 'authenticator' && enrolment) {
    return (
      <Frame title="Add a new authenticator">
        <form onSubmit={finish} className="space-y-5">
          <p className="text-sm text-mist">
            Your old password, recovery key and authenticator stop working once this is confirmed. In an authenticator
            app, add a new account with this key, then type the 6-digit code it shows.
          </p>
          <p className="select-all break-all rounded-lg border border-line bg-ink p-4 font-mono text-base tracking-wider text-paper">
            {groupSecret(enrolment.secret)}
          </p>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <Field label="Code from the new authenticator">
            <TextInput inputMode="numeric" autoComplete="one-time-code" maxLength={7} required value={code} onChange={(e) => setCode(e.target.value)} />
          </Field>
          <div className="flex gap-3">
            <Button tone="quiet" className="flex-1" onClick={cancel}>
              Cancel
            </Button>
            <Button type="submit" className="flex-1" busy={busy}>
              Finish recovery
            </Button>
          </div>
        </form>
      </Frame>
    );
  }

  return (
    <Frame title="Recover your vault">
      <form onSubmit={prepare} className="space-y-5">
        <p className="text-sm text-mist">
          Enter the recovery key you saved when you created the vault, then choose a new master password. Your items
          stay as they are.
        </p>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Field label="Recovery key">
          <Textarea
            spellCheck={false}
            autoComplete="off"
            required
            rows={3}
            className="font-mono"
            value={recoveryText}
            onChange={(e) => setRecoveryText(e.target.value)}
          />
        </Field>
        <Field label="New master password" hint="At least 12 characters.">
          <TextInput type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label="Confirm new master password">
          <TextInput type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <div className="flex gap-3">
          <Button tone="quiet" className="flex-1" onClick={cancel}>
            Back to sign-in
          </Button>
          <Button type="submit" className="flex-1" busy={busy}>
            Continue
          </Button>
        </div>
      </form>
    </Frame>
  );
}
