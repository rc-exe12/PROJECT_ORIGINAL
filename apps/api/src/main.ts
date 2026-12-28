import 'reflect-metadata';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createAppContext, createHttpApp } from './bootstrap';
import { loadConfigFromEnv, type AppConfig } from './config';
import { rotateSetupCode } from './domain/auth';
import { parseDatabaseUrl } from './store/mysql-connection';

async function main(): Promise<void> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  // The default data folder sits beside the compiled output, so it does not depend on the directory the command runs from.
  env.ORIGINAL_DATA_DIR ??= join(__dirname, '..', 'secrets');
  const cfg = loadConfigFromEnv(env);
  if (!cfg.tls && !cfg.allowHttp) {
    throw new Error(
      'no HTTPS certificate found. Create the files in apps/api/certs, or point ORIGINAL_TLS_CERT_FILE and ORIGINAL_TLS_KEY_FILE at them (see docs/SETUP-WINDOWS.md, section 3b). For local testing only, set ORIGINAL_ALLOW_HTTP=1.',
    );
  }
  const httpsOptions = cfg.tls
    ? { cert: readFileSync(cfg.tls.certFile), key: readFileSync(cfg.tls.keyFile), minVersion: 'TLSv1.2' as const }
    : undefined;

  const ctx = createAppContext(cfg);

  if (cfg.databaseUrl) {
    try {
      await ctx.store.transact((tx) => tx.getOwner());
    } catch {
      throw new Error('cannot read the vault tables. Check ORIGINAL_DATABASE_URL and run the migrations (see docs/SETUP-WINDOWS.md).');
    }
    const db = parseDatabaseUrl(cfg.databaseUrl);
    console.log(`Storage: MySQL database "${db.database}" on ${db.host}:${db.port}. Data is kept between runs.`);
  } else {
    console.log('Storage: in memory. Data is erased when the API stops. Set ORIGINAL_DATABASE_URL to keep it.');
  }

  // Issued only while no owner exists. A restart issues a new code, and the old one stops working.
  const setupCode = await rotateSetupCode(ctx);

  const app = await createHttpApp(ctx, { httpsOptions });
  await app.listen(cfg.port, cfg.host);
  console.log(`ORIGINAL API is listening on ${cfg.tls ? 'https' : 'http'}://${cfg.host}:${cfg.port}`);
  if (!cfg.tls) console.log('WARNING: plain HTTP, because ORIGINAL_ALLOW_HTTP=1. Use this for local testing only.');
  console.log(webStatus(cfg));
  if (setupCode && cfg.printSetupCode) printSetupCode(setupCode, cfg);
}

function webStatus(cfg: AppConfig): string {
  const built = cfg.webDir !== null && existsSync(join(cfg.webDir, 'index.html'));
  return built
    ? `Open ${cfg.appOrigin} in your browser to use the web app.`
    : 'The web app is not built yet, so only the API is running. Build it with: npm run build -w @original/web';
}

function printSetupCode(code: string, cfg: AppConfig): void {
  const rule = '='.repeat(64);
  console.log(rule);
  console.log(`FIRST-RUN SETUP CODE (shown once, valid for ${Math.round(cfg.setupCodeSec / 60)} minutes)`);
  console.log('');
  console.log(`    ${code}`);
  console.log('');
  console.log('Enter this code in the app to create the owner account.');
  console.log(rule);
}

main().catch((err: unknown) => {
  console.error('ORIGINAL API failed to start:', err instanceof Error ? err.message : 'unknown error');
  process.exit(1);
});
