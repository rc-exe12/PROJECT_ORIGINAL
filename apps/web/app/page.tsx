'use client';

import { useCallback, useEffect, useState } from 'react';
import { Frame } from '../components/Frame';
import { AccountScreen } from '../components/AccountScreen';
import { RecoveryScreen } from '../components/RecoveryScreen';
import { SetupScreen } from '../components/Setup';
import { SignInScreen } from '../components/SignIn';
import { VaultScreen } from '../components/Vault';
import { useIdleLock } from '../components/useIdleLock';
import { Notice } from '../components/ui';
import { api, describeError } from '../lib/api';

/** The vault locks itself after this long without any input. */
const IDLE_LOCK_MS = 5 * 60 * 1000;

type Screen =
  | { name: 'loading' }
  | { name: 'unreachable'; message: string }
  | { name: 'setup' }
  | { name: 'signin' }
  | { name: 'recovery' }
  | { name: 'vault'; vaultKey: CryptoKey }
  | { name: 'account'; vaultKey: CryptoKey };

/** Decides which screen to show. The vault key lives only in this component's state, so a reload starts at sign-in. */
export default function Page() {
  const [screen, setScreen] = useState<Screen>({ name: 'loading' });
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function start() {
      try {
        const { initialized } = await api.status();
        // A reload loses the vault key, so a session left from before is ended rather than resumed.
        if (initialized) await api.logout().catch(() => undefined);
        if (!cancelled) setScreen(initialized ? { name: 'signin' } : { name: 'setup' });
      } catch (err) {
        if (!cancelled) setScreen({ name: 'unreachable', message: describeError(err) });
      }
    }
    void start();
    return () => {
      cancelled = true;
    };
  }, []);

  const lockNow = useCallback(() => {
    setNotice(null);
    setScreen({ name: 'signin' });
  }, []);

  const lockForInactivity = useCallback(() => {
    void api.logout().catch(() => undefined);
    setNotice('Locked after 5 minutes without activity. Sign in again to continue.');
    setScreen({ name: 'signin' });
  }, []);

  const endSession = useCallback((message: string) => {
    setNotice(message);
    setScreen({ name: 'signin' });
  }, []);

  useIdleLock(screen.name === 'vault' || screen.name === 'account', IDLE_LOCK_MS, lockForInactivity);

  if (screen.name === 'loading') {
    return (
      <Frame title="ORIGINAL">
        <p className="text-sm text-mist">Connecting…</p>
      </Frame>
    );
  }
  if (screen.name === 'unreachable') {
    return (
      <Frame title="ORIGINAL">
        <Notice tone="error">{screen.message}</Notice>
      </Frame>
    );
  }
  if (screen.name === 'setup') {
    return <SetupScreen onDone={(vaultKey) => setScreen({ name: 'vault', vaultKey })} />;
  }
  if (screen.name === 'signin') {
    return (
      <SignInScreen
        notice={notice}
        onUnlocked={(vaultKey) => {
          setNotice(null);
          setScreen({ name: 'vault', vaultKey });
        }}
        onRecover={() => {
          setNotice(null);
          setScreen({ name: 'recovery' });
        }}
      />
    );
  }
  if (screen.name === 'recovery') {
    return (
      <RecoveryScreen
        onRecovered={(vaultKey) => {
          setNotice(null);
          setScreen({ name: 'vault', vaultKey });
        }}
        onCancel={() => setScreen({ name: 'signin' })}
      />
    );
  }
  if (screen.name === 'account') {
    const { vaultKey } = screen;
    return (
      <AccountScreen
        onBack={() => setScreen({ name: 'vault', vaultKey })}
        onLock={lockNow}
        onSessionEnded={endSession}
      />
    );
  }
  const { vaultKey } = screen;
  return (
    <VaultScreen
      vaultKey={vaultKey}
      onLock={lockNow}
      onAccount={() => setScreen({ name: 'account', vaultKey })}
      onSessionEnded={endSession}
    />
  );
}
