import type { Request } from 'express';
import type { RequestMeta } from '../domain/sessions';
import type { Result } from '../result';
import type { SessionRecord } from '../store/types';
import { SESSION_COOKIE, readCookie } from './cookies';

/** The value of a successful domain result. A failure is thrown, so the exception filter turns it into a response. */
export function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw result.error;
  return result.value;
}

export function metaOf(req: Request): RequestMeta {
  return { ip: req.ip ?? req.socket.remoteAddress ?? 'unknown', userAgent: req.get('user-agent') ?? '' };
}

export function cookieOf(req: Request): string | undefined {
  return readCookie(req.headers.cookie, SESSION_COOKIE);
}

/** The part of a session the browser may see. The token, IP and user agent stay on the server. */
export function sessionView(session: SessionRecord) {
  return {
    idleExpiresAt: session.idleExpiresAt,
    absoluteExpiresAt: session.absoluteExpiresAt,
    stepUpUntil: session.stepUpUntil,
  };
}
