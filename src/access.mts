import { createServer } from 'node:net';
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { ensure, LIMITS, randomKey, secret, MIN_PORT } from './shared.mts';

function trustedOrigin(value: string) {
  try {
    const url = new URL(value);
    return value === url.origin && (url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)));
  } catch {
    return false;
  }
}

const accessSchema = z.strictObject({
  origin: z.string().refine(trustedOrigin),
  locale: z.enum(['zh', 'en', 'ja', 'zh-Hant']),
  port: z.int().min(MIN_PORT).max(65535),
  secret, pending: z.boolean(), allowCreate: z.boolean(),
  attachUntil: z.int().nonnegative(),
});
export type Access = z.infer<typeof accessSchema>;
type Setup = Pick<Access, 'origin' | 'allowCreate'> & { locale?: string; port?: string };

function getLocalPort() {
  return new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => {
        if (!address || typeof address === 'string') reject(new Error());
        else resolve(address.port);
      });
    });
  });
}

export function securePath(path: string, directory: boolean) {
  const stats = lstatSync(path, { throwIfNoEntry: false });
  if (!stats) return false;
  ensure(directory ? stats.isDirectory() : stats.isFile(), 'SETUP_REQUIRED');
  if (process.platform !== 'win32') {
    ensure(stats.uid === process.getuid?.() && (stats.mode & 0o077) === 0, 'SETUP_REQUIRED');
  }
  return true;
}

export class AccessFile {
  private readonly file: string;

  constructor(readonly home: string) {
    this.file = join(home, 'access.json');
  }

  read(): Access | undefined {
    if (!securePath(this.home, true) || !securePath(this.file, false)) return;
    return accessSchema.parse(JSON.parse(readFileSync(this.file, 'utf8')));
  }

  async pair(settings: Setup) {
    const config = accessSchema.parse({
      ...settings, port: settings.port === undefined ? await getLocalPort() : Number(settings.port),
      locale: settings.locale ?? 'zh', secret: randomKey(), pending: true, attachUntil: Date.now() + LIMITS.openMs,
    });
    mkdirSync(this.home, { recursive: true, mode: 0o700 });
    const existing = this.read();
    ensure(!existing || (existing.pending && existing.attachUntil <= Date.now()), 'SESSION_ACTIVE');
    if (existing) this.forget();
    writeFileSync(this.file, JSON.stringify(config), { flag: 'wx', mode: 0o600 });
    return 'MP1.' + config.port + '.' + config.secret;
  }

  private replace(config: Access) {
    const temporary = join(this.home, randomKey() + '.tmp');
    writeFileSync(temporary, JSON.stringify(config), { flag: 'wx', mode: 0o600 });
    renameSync(temporary, this.file);
  }

  arm() {
    const config = this.read();
    ensure(config && !config.pending, 'SETUP_REQUIRED');
    this.replace({ ...config, attachUntil: Date.now() + LIMITS.openMs });
  }

  consume(config: Access) {
    const active = this.read();
    ensure(active && active.secret === config.secret, 'SCOPE_DENIED');
    ensure(!active.pending || active.attachUntil > Date.now(), 'SETUP_REQUIRED');
    const registration = {
      ...active, attachUntil: 0, pending: false, secret: active.pending ? randomKey() : active.secret,
    };
    this.replace(registration);
    return registration;
  }

  forget() {
    if (this.read()) rmSync(this.file);
  }
}
