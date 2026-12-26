import 'reflect-metadata';
import { webcrypto } from 'node:crypto';
import { TextDecoder, TextEncoder } from 'node:util';

// Some Node test environments do not expose these globals, and vault-crypto needs all of them.
const g = globalThis as unknown as Record<string, unknown>;
if (!('crypto' in g)) Object.defineProperty(g, 'crypto', { value: webcrypto, configurable: true });
if (typeof g.TextEncoder === 'undefined') g.TextEncoder = TextEncoder;
if (typeof g.TextDecoder === 'undefined') g.TextDecoder = TextDecoder;
if (typeof g.atob === 'undefined') g.atob = (s: string) => Buffer.from(s, 'base64').toString('binary');
if (typeof g.btoa === 'undefined') g.btoa = (s: string) => Buffer.from(s, 'binary').toString('base64');
