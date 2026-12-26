import type { AppConfig } from './config';
import type { ServerKeys } from './server-crypto';
import type { VaultStore } from './store/types';

export const CONFIG = Symbol('CONFIG');
export const CLOCK = Symbol('CLOCK');
export const KEYS = Symbol('KEYS');
export const STORE = Symbol('STORE');
export const APP = Symbol('APP');

export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

/** Everything the domain services need, injected as one object. */
export interface AppContext {
  readonly cfg: AppConfig;
  readonly clock: Clock;
  readonly keys: ServerKeys;
  readonly store: VaultStore;
}
