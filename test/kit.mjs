import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export { sandbox, bin } from './client.mjs';
export { codexHost } from './codex.mjs';

export async function waitFor(check, timeout = 15000) {
  const end = Date.now() + timeout;
  do {
    const result = await check();
    if (result) return result;
    await delay(100);
  } while (Date.now() < end);
  throw Error('Timeout waiting for ' + check.toString().slice(0, 120));
}

export async function testHost(origin) {
  const root = join(import.meta.dirname, '..');
  // The browser suite and the mock site can build at the same time for different origins.
  const site = origin && createHash('sha256').update(origin).digest('hex').slice(0, 16);
  const outfile = join(root, site ? 'dist/test-site-host-' + site + '.mjs' : 'dist/test-host.mjs');
  await build({ absWorkingDir: root, entryPoints: ['test/host.mts'], outfile, platform: 'node', bundle: true,
    target: 'node22', packages: 'external', format: 'esm',
    define: { 'process.env.CANVAS_TEST_ORIGIN': origin ? JSON.stringify(origin) : 'undefined' } });
  return outfile;
}

export function launches(home) {
  const path = join(home, 'launches');
  return existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n') : [];
}
