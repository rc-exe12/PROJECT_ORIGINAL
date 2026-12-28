'use client';

import { useState, type FormEvent } from 'react';
import { adoptVaultKey, createAccount, groupSecret, passwordProblem, type NewAccount } from '../lib/vault';
import { ApiFailure, api, describeError, type SetupEnrollment } from '../lib/api';
import { Frame } from './Frame';
import { Button, Field, Notice, TextInput } from './ui';

type Step =
  | { name: 'create' }
  | { name: 'recovery'; account: NewAccount; enrollment: SetupEnrollment }
  | { name: 'authenticator'; account: NewAccount; enrollment: SetupEnrollment };

/** First-run setup: the setup code, the master password, the recovery key, and the authenticator. */
export function SetupScreen({ onDone }: { onDone: (vaultKey: CryptoKey) => void }) {
  const [step, setStep] = useState<Step>({ name: 'create' });
  const [notice, setNotice] = useState<string | null>(null);

  if (step.name === 'create') {
    return (
      <Frame title="Create your vault">
        <CreateStep
          notice={notice}
          onCreated={(account, enrollment) => {
            setNotice(null);
            setStep({ name: 'recovery', account, enrollment });
          }}
        />
      </Frame>
    );
  }

  if (step.name === 'recovery') {
    const { account, enrollment } = step;
    return (
      <Frame title="Save your recovery key">
        <RecoveryStep recoveryKey={account.recoveryKey} onContinue={() => setStep({ name: 'authenticator', account, enrollment })} />
      </Frame>
    );
  }

  const { account, enrollment } = step;
  return (
    <Frame title="Add your authenticator">
      <AuthenticatorStep
        account={account}
        enrollment={enrollment}
        onDone={onDone}
        onExpired={(message) => {
          setNotice(message);
          setStep({ name: 'create' });
        }}
      />
    </Frame>
  );
}

function CreateStep({
  notice,
  onCreated,
}: {
  notice: string | null;
  onCreated: (account: NewAccount, enrollment: SetupEnrollment) => void;
}) {
  const [setupCode, setSetupCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = setupCode.trim();
    if (code.length < 10) return setError('Enter the setup code shown in the ORIGINAL API window.');
    const problem = passwordProblem(password);
    if (problem) return setError(problem);
    if (password !== confirm) return setError('The two passwords do not match.');
    setBusy(true);
    setError(null);
    try {
      // The password becomes an authentication proof and a key-wrapping key here. Only those leave the browser.
      const account = await createAccount(password);
      const enrollment = await api.setupBegin(code, account.payload);
      setPassword('');
      setConfirm('');
      onCreated(account, enrollment);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      {notice ? <Notice tone="info">{notice}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      <Field label="Setup code" hint="Shown once in the ORIGINAL API window. It expires after 30 minutes.">
        <TextInput autoComplete="off" spellCheck={false} placeholder="XXXX-XXXX-XXXX-XXXX" required value={setupCode} onChange={(e) => setSetupCode(e.target.value)} />
      </Field>
      <Field label="Master password" hint="At least 12 characters. It unlocks your vault and is never stored.">
        <TextInput type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <Field label="Confirm master password">
        <TextInput type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </Field>
      <Button type="submit" className="w-full" busy={busy}>
        Continue
      </Button>
    </form>
  );
}

function RecoveryStep({ recoveryKey, onContinue }: { recoveryKey: string; onContinue: () => void }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

  function copy() {
    navigator.clipboard
      .writeText(recoveryKey)
      .then(() => setCopied(true))
      .catch(() => setCopied(false));
  }

  return (
    <div className="space-y-5">
      <Notice tone="info">
        This recovery key is the only way back in if you forget your master password. Write it down or store it somewhere
        safe, away from this computer. It is shown only now.
      </Notice>
      <p className="break-all rounded-lg border border-line bg-ink p-4 font-mono text-sm leading-7 text-paper">{recoveryKey}</p>
      <div className="flex flex-wrap items-center gap-3">
        <Button tone="quiet" onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <label className="flex items-start gap-3 text-sm text-paper/90">
        <input type="checkbox" className="mt-1 size-4 accent-ember" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        <span>I have saved the recovery key somewhere safe.</span>
      </label>
      <Button className="w-full" disabled={!saved} onClick={onContinue}>
        Continue
      </Button>
    </div>
  );
}

function AuthenticatorStep({
  account,
  enrollment,
  onDone,
  onExpired,
}: {
  account: NewAccount;
  enrollment: SetupEnrollment;
  onDone: (vaultKey: CryptoKey) => void;
  onExpired: (message: string) => void;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.setupComplete(enrollment.enrollmentId, code.replace(/\s/g, ''));
      onDone(await adoptVaultKey(account.vaultKey));
    } catch (err) {
      if (err instanceof ApiFailure && err.status === 410) {
        onExpired(err.message);
        return;
      }
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <p className="text-sm text-mist">
        In an authenticator app, add an account and choose to enter a key. Use this key, then type the 6-digit code the app
        shows.
      </p>
      <p className="select-all break-all rounded-lg border border-line bg-ink p-4 font-mono text-base tracking-wider text-paper">
        {groupSecret(enrollment.secret)}
      </p>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <Field label="Code from your authenticator">
        <TextInput inputMode="numeric" autoComplete="one-time-code" maxLength={7} required value={code} onChange={(e) => setCode(e.target.value)} />
      </Field>
      <Button type="submit" className="w-full" busy={busy}>
        Finish setup
      </Button>
    </form>
  );
}
