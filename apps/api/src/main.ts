import 'reflect-metadata';
import { join } from 'node:path';
import { createAppContext, createHttpApp } from './bootstrap';
import { loadConfigFromEnv, type AppConfig } from './config';
import { rotateSetupCode } from './domain/auth';

async function main(): Promise<void> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  // The default data folder sits beside the compiled output, so it does not depend on the directory the command runs from.
  env.ORIGINAL_DATA_DIR ??= join(__dirname, '..', 'secrets');
  const cfg = loadConfigFromEnv(env);
  const ctx = createAppContext(cfg);

  // Issued only while no owner exists. A restart issues a new code, and the old one stops working.
  const setupCode = await rotateSetupCode(ctx);

  const app = await createHttpApp(ctx);
  await app.listen(cfg.port, cfg.host);
  console.log(`ORIGINAL API is listening on http://${cfg.host}:${cfg.port}`);
  console.log(`Only the web app at ${cfg.appOrigin} can change data.`);
  if (setupCode && cfg.printSetupCode) printSetupCode(setupCode, cfg);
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
