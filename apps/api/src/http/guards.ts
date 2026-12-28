import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import type { AppContext } from '../tokens';
import { sendError } from './responses';

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Refuses any request whose Host header is not on the allowlist. This defeats DNS-rebinding attacks. */
export function hostGuard(ctx: AppContext): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const host = (req.headers.host ?? '').toLowerCase();
    if (!ctx.cfg.allowedHosts.includes(host)) {
      sendError(res, 403, 'forbidden_host', 'This request was addressed to an unexpected host name.');
      return;
    }
    next();
  };
}

/** The web app's own origin, and its 127.0.0.1 alias, are the only origins that may change data. */
function isAllowedOrigin(ctx: AppContext, origin: string | undefined): boolean {
  return typeof origin === 'string' && ctx.cfg.allowedOrigins.includes(origin);
}

/** Every state-changing request must come from the ORIGINAL web app's origin. */
export function originGuard(ctx: AppContext): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (UNSAFE_METHODS.has(req.method) && !isAllowedOrigin(ctx, req.headers.origin)) {
      sendError(res, 403, 'forbidden_origin', 'The request did not come from the ORIGINAL web app.');
      return;
    }
    next();
  };
}

/** Bodies must be JSON. Form posts and plain-text posts are refused before anything is parsed. */
export function jsonOnlyGuard(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!UNSAFE_METHODS.has(req.method)) {
      next();
      return;
    }
    const hasBody = Number(req.headers['content-length'] ?? 0) > 0 || req.headers['transfer-encoding'] !== undefined;
    const isJson = (req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json');
    if (hasBody && !isJson) {
      sendError(res, 415, 'unsupported_media_type', 'Send the request body as application/json.');
      return;
    }
    next();
  };
}

/** Parses JSON bodies up to the configured size. Parse failures become stable error responses. */
export function jsonBody(ctx: AppContext): RequestHandler {
  const parse = express.json({ limit: ctx.cfg.bodyLimit, strict: true, type: 'application/json' });
  return (req: Request, res: Response, next: NextFunction): void => {
    parse(req, res, (err?: unknown) => {
      if (!err) {
        next();
        return;
      }
      if ((err as { type?: string }).type === 'entity.too.large') {
        sendError(res, 413, 'payload_too_large', 'The request is larger than the server accepts.');
        return;
      }
      sendError(res, 400, 'invalid_json', 'The request body is not valid JSON.');
    });
  };
}

/** Fixed-window limit per address. Auth-related routes get a smaller allowance than the rest. */
export function rateLimit(ctx: AppContext): RequestHandler {
  const windows = new Map<string, { count: number; resetAt: number }>();
  const windowMs = ctx.cfg.rateWindowSec * 1000;
  return (req: Request, res: Response, next: NextFunction): void => {
    const now = ctx.clock.now();
    const isAuth = req.path.startsWith('/api/auth/') || req.path.startsWith('/api/setup/') || req.path.startsWith('/api/recovery/');
    const limit = isAuth ? ctx.cfg.rateLimit.auth : ctx.cfg.rateLimit.api;
    const key = `${isAuth ? 'auth' : 'api'}|${req.ip ?? 'unknown'}`;
    let window = windows.get(key);
    if (!window || now >= window.resetAt) {
      window = { count: 0, resetAt: now + windowMs };
      windows.set(key, window);
    }
    window.count += 1;
    if (window.count > limit) {
      const retryAfter = Math.max(1, Math.ceil((window.resetAt - now) / 1000));
      sendError(res, 429, 'rate_limited', 'Too many requests. Wait before trying again.', {
        'Retry-After': String(retryAfter),
      });
      return;
    }
    next();
  };
}

/** Nothing the API returns may be cached by the browser or any intermediary. */
export function noStore(): RequestHandler {
  return (_req: Request, res: Response, next: NextFunction): void => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    next();
  };
}
