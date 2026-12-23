import { lstatSync, mkdirSync } from 'node:fs';
import { z } from 'zod';
import { ensure, exchangeKeys, MIN_PORT } from './shared.mts';

const site = z.url().refine(value => {
  const url = URL.parse(value);
  return url?.origin === value && (url.protocol === 'https:' ||
    (url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)));
});
const settings = z.strictObject({
  origin: site.default('https://pindou.ciya.club'),
  origin3d: site.optional(),
  locale: z.enum(['zh', 'en', 'ja', 'zh-Hant']).default('zh'),
  port: z.coerce.number().int().min(MIN_PORT).max(65535).optional(),
});

export function securePath(path: string, directory: boolean) {
  const stats = lstatSync(path, { throwIfNoEntry: false });
  if (!stats) return false;
  ensure(directory ? stats.isDirectory() : stats.isFile(), 'SETUP_REQUIRED');
  if (process.platform !== 'win32') {
    ensure(stats.uid === process.getuid?.() && (stats.mode & 0o077) === 0, 'SETUP_REQUIRED');
  }
  return true;
}

export type LaunchSettings = { origin?: string; origin3d?: string; locale?: string; port?: string };

export function accessFactory(home: string, options: LaunchSettings) {
  const { origin, origin3d, locale, port } = settings.parse(options);
  let exchange: ReturnType<typeof exchangeKeys> | undefined;
  return async (kind: '2d' | '3d' = '2d') => {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    securePath(home, true);
    // Reuse only the process identity. Each connection still has a fresh browser key and challenge.
    exchange ??= exchangeKeys();
    return { origin: kind === '3d' ? origin3d ?? origin : origin, kind, locale, port: port ?? 0, exchange: await exchange };
  };
}

export type Access = Awaited<ReturnType<ReturnType<typeof accessFactory>>>;
