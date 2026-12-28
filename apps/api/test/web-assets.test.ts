import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { inlineScriptHashes, loadWebAssets } from '../src/web-assets';

const hashOf = (text: string): string => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;

describe('inline script hashes', () => {
  it('hashes the executable inline scripts exactly as written, and nothing else', () => {
    const html =
      '<script>self.__next_f=[]</script><script src="/x.js"></script>' +
      '<script type="application/json">{"a":1}</script><script type="module">import "/m.js"</script>';
    expect(inlineScriptHashes(html)).toEqual([hashOf('self.__next_f=[]'), hashOf('import "/m.js"')]);
  });

  it('lists each distinct script once', () => {
    expect(inlineScriptHashes('<script>x()</script><script>x()</script>')).toEqual([hashOf('x()')]);
  });
});

describe('loading the built web app', () => {
  let dir: string | undefined;

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it('returns null when there is no web app', () => {
    expect(loadWebAssets(null)).toBeNull();
    expect(loadWebAssets(join(tmpdir(), 'original-no-such-web-folder'))).toBeNull();
  });

  it('reads index.html and the hashes of its scripts', () => {
    dir = mkdtempSync(join(tmpdir(), 'original-web-'));
    writeFileSync(join(dir, 'index.html'), '<html><script>boot()</script></html>');
    const web = loadWebAssets(dir);
    expect(web?.indexHtml.toString('utf8')).toContain('boot()');
    expect(web?.scriptHashes).toEqual([hashOf('boot()')]);
  });
});
