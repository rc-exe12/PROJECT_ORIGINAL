import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import type { NextFunction, Request, Response } from 'express';
import { loadWebAssets, type WebAssets } from './web-assets';
import type { NestApplicationOptions } from '@nestjs/common';
import { AppModule } from './app.module';
import type { AppConfig } from './config';
import { ApiExceptionFilter } from './http/api-exception.filter';
import { hostGuard, jsonBody, jsonOnlyGuard, noStore, originGuard, rateLimit } from './http/guards';
import { deriveServerKeys, loadOrCreateRootKey } from './server-crypto';
import { MemoryStore } from './store/memory-store';
import { MysqlStore } from './store/mysql-store';
import { systemClock, type AppContext } from './tokens';

/**
 * The Content-Security-Policy. Scripts come only from this origin and only from the inline blocks the built page
 * contains, listed by hash, plus WebAssembly, which the password hashing needs. Nothing loads from another origin.
 */
export function webPolicy(web: WebAssets | null): Record<string, string[]> {
  return {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'", "'wasm-unsafe-eval'", ...(web?.scriptHashes ?? [])],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", 'data:'],
    fontSrc: ["'self'"],
    connectSrc: ["'self'"],
    objectSrc: ["'none'"],
    frameAncestors: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
  };
}

/** One year. Browsers remember it, so the API must keep being served over HTTPS. */
const HSTS = { maxAge: 31536000, includeSubDomains: false, preload: false } as const;

/** Production context: keys from the data folder, the real clock, and the in-memory store. */
export function createAppContext(cfg: AppConfig): AppContext {
  return {
    cfg,
    clock: systemClock,
    keys: deriveServerKeys(loadOrCreateRootKey(cfg.dataDir)),
    store: cfg.databaseUrl ? new MysqlStore(cfg.databaseUrl) : new MemoryStore(),
  };
}

/**
 * Builds the HTTP application. Order matters: response headers first, then the Host check, the rate limit,
 * the Origin check and the body rules. Only requests that pass all of these have their body parsed and reach a route.
 */
export async function createHttpApp(
  ctx: AppContext,
  options: { readonly httpsOptions?: NonNullable<NestApplicationOptions['httpsOptions']> } = {},
): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(ctx), {
    bodyParser: false,
    logger: false,
    httpsOptions: options.httpsOptions,
  });
  app.disable('x-powered-by');
  // HSTS tells browsers to use HTTPS for this host from now on. It is switched off with ORIGINAL_HSTS=off.
  const web = loadWebAssets(ctx.cfg.webDir);
  app.use(
    helmet({
      hsts: ctx.cfg.hsts ? HSTS : false,
      contentSecurityPolicy: { useDefaults: false, directives: webPolicy(web) },
    }),
  );
  app.use(noStore());
  app.use(hostGuard(ctx));
  app.use(rateLimit(ctx));
  app.use(originGuard(ctx));
  app.use(jsonOnlyGuard());
  app.use(jsonBody(ctx));
  if (web && ctx.cfg.webDir) {
    // The page comes from memory, so the hashes in the policy always match the bytes the browser receives.
    app.use((req: Request, res: Response, next: NextFunction): void => {
      if (req.method === 'GET' && (req.path === '/' || req.path === '/index.html')) {
        res.type('html').send(web.indexHtml);
        return;
      }
      next();
    });
    app.useStaticAssets(ctx.cfg.webDir, { index: false, dotfiles: 'ignore' });
  }
  app.useGlobalFilters(new ApiExceptionFilter());
  return app;
}
