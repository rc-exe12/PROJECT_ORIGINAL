'use client';

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { ApiFailure, api, describeError, type AuditEvent, type NewEnrollment } from '../lib/api';
import { auditLabel } from '../lib/audit';
import { changeMasterPassword, finishAuthenticatorChange, normalizeCode, startAuthenticatorChange } from '../lib/account';
import { groupSecret, passwordProblem } from '../lib/vault';
import { Frame } from './Frame';
import { ConfirmFields } from './Fields';
import { Button, Field, Notice, TextInput } from './ui';

type Tab = 'password' | 'authenticator' | 'activity';

/** The account and security screen: change the master password, change the authenticator, and read the activity log. */
export function AccountScreen({
  onBack,
  onLock,
  onSessionEnded,
}: {
  onBack: () => void;
  onLock: () => void;
  onSessionEnded: (message: string) => void;
}) {
  const [tab, setTab] = useState<Tab>('password');

  async function lock() {
    await api.logout().catch(() => undefined);
    onLock();
  }

  return (
    <Frame
      title="Account and security"
      width="wide"
      action={
        <div className="flex gap-2">
          <Button tone="quiet" onClick={onBack}>
            Back to vault
          </Button>
          <Button tone="quiet" onClick={() => void lock()}>
            Lock
          </Button>
        </div>
      }
    >
      <div className="space-y-6">
        <div role="tablist" className="flex flex-wrap gap-2">
          <TabButton active={tab === 'password'} onClick={() => setTab('password')}>
            Master password
          </TabButton>
          <TabButton active={tab === 'authenticator'} onClick={() => setTab('authenticator')}>
            Authenticator
          </TabButton>
          <TabButton active={tab === 'activity'} onClick={() => setTab('activity')}>
            Activity
          </TabButton>
        </div>
        {tab === 'password' ? <PasswordPanel onSessionEnded={onSessionEnded} /> : null}
        {tab === 'authenticator' ? <AuthenticatorPanel onSessionEnded={onSessionEnded} /> : null}
        {tab === 'activity' ? <ActivityPanel onSessionEnded={onSessionEnded} /> : null}
      </div>
    </Frame>
  );
}

/** A session that has ended sends the person back to sign-in. Any other failure is shown where it happened. */
function failureMessage(err: unknown, onSessionEnded: (message: string) => void): string | null {
  if (err instanceof ApiFailure && err.code === 'not_signed_in') {
    onSessionEnded('Your session ended. Sign in again to continue.');
    return null;
  }
  return describeError(err);
}

function PasswordPanel({ onSessionEnded }: { onSessionEnded: (message: string) => void }) {
  const [current, setCurrent] = useState('');
  const [code, setCode] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const problem = passwordProblem(next);
    if (problem) {
      setError(problem);
      return;
    }
    if (next !== confirm) {
      setError('The two new passwords do not match.');
      return;
    }
    if (normalizeCode(code).length !== 6) {
      setError('Enter the 6-digit code from your authenticator.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const key = await changeMasterPassword(api, current, code, next);
      setCurrent('');
      setCode('');
      setNext('');
      setConfirm('');
      setRecoveryKey(key);
    } catch (err) {
      setError(failureMessage(err, onSessionEnded));
    } finally {
      setBusy(false);
    }
  }

  if (recoveryKey) {
    return (
      <div className="space-y-5">
        <Notice tone="success">Your master password was changed. Your other sessions were signed out.</Notice>
        <Notice tone="info">
          This is your new recovery key. The old one no longer works. Save it now, because it is shown only once.
        </Notice>
        <p className="break-all rounded-lg border border-line bg-ink p-4 font-mono text-sm leading-7 text-paper">{recoveryKey}</p>
        <label className="flex items-start gap-3 text-sm text-paper/90">
          <input type="checkbox" className="mt-1 size-4 accent-ember" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
          <span>I have saved the new recovery key somewhere safe.</span>
        </label>
        <Button
          className="w-full"
          disabled={!saved}
          onClick={() => {
            setRecoveryKey(null);
            setSaved(false);
          }}
        >
          Done
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <p className="text-sm text-mist">
        Your current password and a code from your authenticator confirm the change. Your items stay as they are.
      </p>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <ConfirmFields password={current} code={code} onPassword={setCurrent} onCode={setCode} />
      <Field label="New master password" hint="At least 12 characters.">
        <TextInput type="password" autoComplete="new-password" required value={next} onChange={(e) => setNext(e.target.value)} />
      </Field>
      <Field label="Confirm new master password">
        <TextInput type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </Field>
      <Button type="submit" className="w-full" busy={busy}>
        Change master password
      </Button>
    </form>
  );
}

function AuthenticatorPanel({ onSessionEnded }: { onSessionEnded: (message: string) => void }) {
  const [stage, setStage] = useState<'form' | 'enrol' | 'done'>('form');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [enrolment, setEnrolment] = useState<NewEnrollment | null>(null);
  const [newCode, setNewCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const started = await startAuthenticatorChange(api, password, code);
      setEnrolment(started);
      setPassword('');
      setCode('');
      setStage('enrol');
    } catch (err) {
      setError(failureMessage(err, onSessionEnded));
    } finally {
      setBusy(false);
    }
  }

  async function finish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enrolment) return;
    setBusy(true);
    setError(null);
    try {
      await finishAuthenticatorChange(api, enrolment.enrollmentId, newCode);
      setNewCode('');
      setEnrolment(null);
      setStage('done');
    } catch (err) {
      setError(failureMessage(err, onSessionEnded));
    } finally {
      setBusy(false);
    }
  }

  if (stage === 'done') {
    return (
      <div className="space-y-5">
        <Notice tone="success">Your authenticator was changed. The old one no longer works.</Notice>
        <Button tone="quiet" onClick={() => setStage('form')}>
          Done
        </Button>
      </div>
    );
  }

  if (stage === 'enrol' && enrolment) {
    return (
      <form onSubmit={finish} className="space-y-5">
        <p className="text-sm text-mist">
          In your authenticator app, add a new account with this key, then type the 6-digit code it shows. Your old
          authenticator keeps working until you do.
        </p>
        <p className="select-all break-all rounded-lg border border-line bg-ink p-4 font-mono text-base tracking-wider text-paper">
          {groupSecret(enrolment.secret)}
        </p>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Field label="Code from the new authenticator">
          <TextInput inputMode="numeric" autoComplete="one-time-code" maxLength={7} required value={newCode} onChange={(e) => setNewCode(e.target.value)} />
        </Field>
        <div className="flex gap-3">
          <Button type="button" tone="quiet" className="flex-1" onClick={() => setStage('form')}>
            Cancel
          </Button>
          <Button type="submit" className="flex-1" busy={busy}>
            Confirm new authenticator
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={start} className="space-y-5">
      <p className="text-sm text-mist">
        Your master password and a code from your current authenticator confirm the change. Then you add the new
        authenticator and confirm it with a code from that app.
      </p>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <ConfirmFields password={password} code={code} onPassword={setPassword} onCode={setCode} />
      <Button type="submit" className="w-full" busy={busy}>
        Start changing the authenticator
      </Button>
    </form>
  );
}

function ActivityPanel({ onSessionEnded }: { onSessionEnded: (message: string) => void }) {
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setBusy(true);
    setError(null);
    try {
      const { events: list } = await api.auditEvents(200);
      setEvents(list);
    } catch (err) {
      setError(failureMessage(err, onSessionEnded));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void load();
    // Loads once when the tab opens. Refresh reloads it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-mist">Recent changes and sign-ins. Passwords, codes and item contents are never recorded.</p>
        <Button tone="quiet" onClick={() => void load()} busy={busy}>
          Refresh
        </Button>
      </div>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {events && events.length === 0 ? <p className="text-sm text-mist">Nothing has been recorded yet.</p> : null}
      <ul className="max-h-[60dvh] divide-y divide-line overflow-y-auto rounded-lg border border-line">
        {(events ?? []).map((event, index) => (
          <li key={`${event.at}-${index}`} className="grid gap-1 px-4 py-3 text-sm sm:grid-cols-[12rem_minmax(0,1fr)]">
            <span className="text-mist">{new Date(event.at).toLocaleString()}</span>
            <span>
              <span className="block text-paper">{auditLabel(event.type)}</span>
              {event.detail ? <span className="block break-all text-xs text-mist">{event.detail}</span> : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`rounded-lg px-3 py-2 text-sm font-medium transition ${
        active ? 'bg-ember text-ink' : 'border border-line text-mist hover:text-paper'
      }`}
    >
      {children}
    </button>
  );
}
