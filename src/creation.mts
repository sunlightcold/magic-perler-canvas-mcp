import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { CANVAS_MAJOR, CanvasError, ensure, LIMITS, type CanvasResult, type ToolArgs, type PageFrame } from './shared.mts';
import type { Access } from './access.mts';

type Create = ToolArgs<'canvas_create'>;
type Phase = 'opening' | 'creating' | 'restoring';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const fingerprint = (args: Create) => hash(JSON.stringify(args));
const dedupeMs = 24 * 60 * 60 * 1000;

// Explorer can open a folder instead of dispatching a localhost URL. Use Windows'
// registered protocol handler and keep the invitation out of command-line text.
const windowsOpen = [
  "$ErrorActionPreference = 'Stop'",
  '$info = New-Object System.Diagnostics.ProcessStartInfo',
  '$info.UseShellExecute = $true',
  '$info.FileName = $env:MAGIC_PERLER_LAUNCH_URL',
  '$env:MAGIC_PERLER_LAUNCH_URL = $null',
  '[void][System.Diagnostics.Process]::Start($info)',
].join('; ');

export function openBrowser(url: URL): Promise<void> {
  const windows = process.platform === 'win32';
  const program = windows ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : process.platform === 'darwin' ? '/usr/bin/open' : 'xdg-open';
  const args = windows ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', windowsOpen] : [url.href];
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, {
      stdio: 'ignore', shell: false, windowsHide: true,
      env: windows ? { ...process.env, MAGIC_PERLER_LAUNCH_URL: url.href } : process.env,
    });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error('Browser launch failed')));
    child.unref();
  });
}

export function launchUrl(access: Access, launch: string, action: 'connect' | 'create' = 'create', editorRef?: string) {
  const prefix = access.locale === 'zh' ? '' : '/' + access.locale;
  const path = access.kind === '3d' ? '/design3d/' : prefix + '/canvas/new';
  const kind = access.kind === '3d' ? '3d' : '';
  const hash = `${action}${kind}=${CANVAS_MAJOR}.${launch}.${access.port}.${access.exchange.publicKey}`;
  return new URL(path + '#' + hash + (editorRef ? '.' + editorRef : ''), access.origin);
}

export class Creations {
  private current?: { id: string; digest: string; receipt: CanvasResult };
  private finished = new Map<string, { digest: string; error: string; expires: number }>();
  pending?: { id: string; launch: string; size: { width: number; height: number } | null; expires: number; phase: Phase };

  constructor(private home: string) {}

  private file(id: string) {
    return join(this.home, 'create-' + hash(id));
  }

  private prune(now: number) {
    for (const [key, record] of this.finished) {
      if (record.expires <= now) this.finished.delete(key);
    }
  }

  private lookup(id: string, digest?: string) {
    const entry = this.current?.id === id ? this.current : this.finished.get(hash(id));
    if (!entry) return;
    if ('expires' in entry && entry.expires <= Date.now()) {
      this.finished.delete(hash(id));
      return;
    }
    ensure(!digest || digest === entry.digest, 'REQUEST_ID_CONFLICT');
    if ('error' in entry) throw new CanvasError(entry.error);
    return entry.receipt;
  }

  result(id: string) {
    return this.lookup(id) ?? { status: 'unknown' };
  }

  prior(args: Create) {
    const id = args.requestId;
    const digest = fingerprint(args);
    const existing = this.lookup(id, digest);
    if (existing) return existing;
    const path = this.file(id);
    if (!existsSync(path) || Date.now() - statSync(path).mtimeMs >= dedupeMs) return;
    ensure(readFileSync(path, 'utf8') === digest, 'REQUEST_ID_CONFLICT');
    throw new CanvasError('RESULT_UNKNOWN');
  }

  reserve(args: Create) {
    const now = Date.now();
    this.prune(now);
    let attempts = 0;
    for (const name of readdirSync(this.home)) {
      if (!/^create-[0-9a-f]{64}$/.test(name)) continue;
      const path = join(this.home, name);
      const age = now - statSync(path).mtimeMs;
      if (age < 60_000) attempts++;
      if (age >= dedupeMs) unlinkSync(path);
    }
    ensure(attempts < 3, 'RATE_LIMITED');
    const { requestId: id, width = 50, height = 50 } = args;
    const digest = fingerprint(args);
    try {
      writeFileSync(this.file(id), digest, { flag: 'wx', mode: 0o600, flush: true });
    } catch {
      throw new CanvasError('RESULT_UNKNOWN');
    }
    // Keep the previous receipt live until the new request has a durable reservation.
    this.end();
    this.current = { id, digest, receipt: {} };
    const size = args.kind === '3d' ? null : { width, height };
    this.pending = { id, launch: randomUUID(), size, expires: now + LIMITS.openMs, phase: 'opening' };
    this.progress('opening');
    return this.pending;
  }

  progress(phase: Phase) {
    const current = this.pending;
    ensure(current && this.current, 'SCOPE_DENIED');
    if (phase === 'creating') current.expires = Date.now() + LIMITS.restoreMs;
    current.phase = phase;
    this.current.receipt = { requestId: current.id, status: 'processing', phase, retryAfterMs: 1000 };
  }

  bind(frame: Extract<PageFrame, { kind: 'ready' | 'ready3d' }>) {
    const current = this.pending;
    if (!current) return;
    ensure(this.current && current.phase === 'restoring' && current.expires > Date.now(), 'SCOPE_DENIED');
    ensure(frame.kind === 'ready3d' ? !current.size :
      current.size?.width === frame.width && current.size.height === frame.height, 'SCOPE_DENIED');
    this.current.receipt = {
      requestId: current.id, status: 'ready', canvasId: frame.canvasId, revision: frame.revision,
      colorSystem: frame.colorSystem, total: 0,
      ...(frame.kind === 'ready3d' ? { kind: '3d' } : {
        width: frame.width, height: frame.height, board: 'rectangle', targetMode: 'currentLayer', targetState: 'ready',
      }),
    };
    this.pending = undefined;
  }

  end(code?: string) {
    if (!this.current) return;
    const { id, digest } = this.current;
    const phase = this.pending?.phase;
    const fallback = phase === 'restoring' ? 'CREATED_NOT_BOUND'
      : phase === 'creating' ? 'RESULT_UNKNOWN' : 'LAUNCH_FAILED';
    // Ended sessions retain no request text, handle, palette or dimensions.
    const error = phase ? code ?? fallback : 'SESSION_ENDED';
    this.finished.set(hash(id), { digest, error, expires: Date.now() + dedupeMs });
    this.current = undefined;
    this.pending = undefined;
  }
}
