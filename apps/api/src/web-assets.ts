import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The built web app, read at startup. The page stays in memory, so its script hashes always match what is served. */
export interface WebAssets {
  readonly indexHtml: Buffer;
  /** Hashes of the page's inline scripts, in the form a Content-Security-Policy source list expects. */
  readonly scriptHashes: readonly string[];
}

/** Returns null when the web app has not been built, so the API can say so instead of failing to start. */
export function loadWebAssets(webDir: string | null): WebAssets | null {
  if (webDir === null) return null;
  const file = join(webDir, 'index.html');
  if (!existsSync(file)) return null;
  const indexHtml = readFileSync(file);
  return { indexHtml, scriptHashes: inlineScriptHashes(indexHtml.toString('utf8')) };
}

/** Script types a browser runs. Data blocks such as application/json are never run, so they are not hashed. */
const EXECUTABLE_TYPES = new Set(['', 'text/javascript', 'application/javascript', 'module']);

/** Hashes each inline script a browser will run. External scripts are allowed by origin, not by hash. */
export function inlineScriptHashes(html: string): string[] {
  const hashes = new Set<string>();
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attributes = match[1] ?? '';
    if (/\bsrc\s*=/i.test(attributes)) continue;
    const type = (/\btype\s*=\s*["']?([^"'\s>]*)/i.exec(attributes)?.[1] ?? '').toLowerCase();
    if (!EXECUTABLE_TYPES.has(type)) continue;
    const digest = createHash('sha256').update(match[2] ?? '', 'utf8').digest('base64');
    hashes.add(`'sha256-${digest}'`);
  }
  return [...hashes];
}
