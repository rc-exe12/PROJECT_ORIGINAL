'use client';

import { useEffect } from 'react';

const ACTIVITY = ['pointerdown', 'keydown', 'mousemove', 'wheel', 'touchstart', 'scroll'] as const;

/** Calls onIdle once the person has done nothing for timeoutMs. Any input restarts the countdown. */
export function useIdleLock(active: boolean, timeoutMs: number, onIdle: () => void): void {
  useEffect(() => {
    if (!active) return;
    let timer = window.setTimeout(onIdle, timeoutMs);
    const restart = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(onIdle, timeoutMs);
    };
    for (const name of ACTIVITY) window.addEventListener(name, restart, { passive: true });
    return () => {
      window.clearTimeout(timer);
      for (const name of ACTIVITY) window.removeEventListener(name, restart);
    };
  }, [active, timeoutMs, onIdle]);
}
