import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import type { AppConfig } from './config';
import { ApiExceptionFilter } from './http/api-exception.filter';
import { hostGuard, jsonBody, jsonOnlyGuard, noStore, originGuard, rateLimit } from './http/guards';
import { deriveServerKeys, loadOrCreateRootKey } from './server-crypto';
import { MemoryStore } from './store/memory-store';
import { MysqlStore } from './store/mysql-store';
import { systemClock, type AppContext } from './tokens';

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
export async function createHttpApp(ctx: AppContext): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(ctx), {
    bodyParser: false,
    logger: false,
  });
  app.disable('x-powered-by');
  // HSTS is only meaningful over HTTPS, which arrives in part 3.
  app.use(helmet({ hsts: false }));
  app.use(noStore());
  app.use(hostGuard(ctx));
  app.use(rateLimit(ctx));
  app.use(originGuard(ctx));
  app.use(jsonOnlyGuard());
  app.use(jsonBody(ctx));
  app.useGlobalFilters(new ApiExceptionFilter());
  return app;
}
