'use client';

import { useEffect, useState } from 'react';
import { Frame } from '../components/Frame';
import { SetupScreen } from '../components/Setup';
import { SignInScreen } from '../components/SignIn';
import { VaultScreen } from '../components/Vault';
import { Notice } from '../components/ui';
import { api, describeError } from '../lib/api';

type Screen =
  | { name: 'loading' }
  | { name: 'unreachable'; message: string }
  | { name: 'setup' }
  | { name: 'signin' }
  | { name: 'vault'; vaultKey: CryptoKey };

/** Decides which screen to show. The vault key lives only in this component's state, so a reload always starts at sign-in. */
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
      />
    );
  }
  return (
    <VaultScreen
      vaultKey={screen.vaultKey}
      onLock={() => {
        setNotice(null);
        setScreen({ name: 'signin' });
      }}
      onSessionEnded={(message) => {
        setNotice(message);
        setScreen({ name: 'signin' });
      }}
    />
  );
}
