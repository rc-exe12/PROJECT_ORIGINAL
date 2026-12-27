import type { CookieOptions } from 'express';

export const SESSION_COOKIE = 'original_session';

/**
 * HttpOnly hides the cookie from page scripts.
 * Secure asks browsers to send it only over HTTPS. Localhost is the local exception, and each browser must confirm it.
 * SameSite=Strict stops the cookie being sent on any cross-site request.
 */
export const SESSION_COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict',
  path: '/',
};

/** Reads one cookie from a Cookie header. Returns undefined when it is absent. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}
