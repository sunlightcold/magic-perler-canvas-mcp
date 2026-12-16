import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { version } from '../package.json';
import { securePath } from './access.mts';
import { CANVAS_VERSION } from './shared.mts';
import { checkRelease, compare, release, releasesUrl, type Release, type Request } from './updates.mts';

const cache = z.strictObject({
  current: z.literal(version), checkedAt: z.int().nonnegative(), failed: z.boolean(),
  release: release.nullable(), notified: z.boolean(),
});
type Cache = z.infer<typeof cache>;
type Options = { home: string; offline?: boolean; request?: Request; now?: () => number };
const day = 86_400_000;
const retry = 3_600_000;
const helper = '幻彩拼豆画布 MCP ' + version;

export function updateNotice(info?: Release) {
  const belowMinimum = info && compare(version, info.minimum) < 0;
  const required = !info || belowMinimum || !info.protocols.includes(CANVAS_VERSION);
  const url = info ? releasesUrl + '/tag/v' + info.latest : releasesUrl;
  let message: string;
  if (!info) {
    message = '当前使用的是' + helper + '。请先保存图纸，再刷新网页并检查助手版本。';
  } else if (required) {
    const reason = belowMinimum
      ? helper + ' 需要升级到 ' + info.minimum + ' 或更高版本。'
      : helper + ' 使用的画布协议 ' + CANVAS_VERSION + ' 已不受支持。';
    message = reason + '请先保存图纸，再按 INSTALL.md 升级并重启客户端。';
  } else {
    message = helper + ' 有兼容更新 ' + info.latest + '，可以继续绘制。升级步骤见 INSTALL.md。';
  }
  return {
    status: required ? 'required' as const : 'available' as const,
    current: version, ...info, url,
    message: message + ' ' + url,
  };
}
export type UpdateNotice = ReturnType<typeof updateNotice>;

export function updateMonitor({ home, offline = false, request, now = Date.now }: Options) {
  const file = join(home, 'update-status.json');
  let memory: Cache | undefined;
  let pending: Promise<Cache> | undefined;

  function read() {
    try {
      if (securePath(home, true) && securePath(file, false) && lstatSync(file).size <= 4096) {
        const saved = cache.parse(JSON.parse(readFileSync(file, 'utf8')));
        if (!memory || saved.checkedAt >= memory.checkedAt) memory = saved;
      }
    } catch { /* A corrupt or unsafe cache cannot supply a notice. */ }
    return memory;
  }

  function save(value: Cache) {
    memory = value;
    try {
      mkdirSync(home, { recursive: true, mode: 0o700 });
      securePath(home, true);
      securePath(file, false);
      const temp = join(home, randomUUID() + '.tmp');
      writeFileSync(temp, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
      renameSync(temp, file);
    } catch { /* A read-only profile can still cache the result for this process. */ }
    return value;
  }

  async function refresh(previous?: Cache) {
    let info: Release | null;
    let failed = false;
    try {
      info = await checkRelease(version, request);
    } catch {
      // Do not erase a known incompatibility on timeout or a malformed response.
      failed = true;
      info = previous?.release ?? null;
    }
    return save({
      current: version, checkedAt: now(), failed, release: info,
      notified: !!previous?.notified && info?.latest === previous.release?.latest,
    });
  }

  async function check(force = false) {
    let state = read();
    const age = now() - (state?.checkedAt ?? 0);
    if (!offline && (pending || force || !state || age < 0 || age >= (state.failed ? retry : day))) {
      pending ??= refresh(state).finally(() => { pending = undefined; });
      state = await pending;
    }
    const info = state?.release;
    if (info && compare(info.latest, version) > 0) {
      const notice = updateNotice(info);
      if (notice.status === 'required' || (!offline && !state?.failed)) return notice;
    }
    const status = offline ? 'offline' : state?.failed ? 'unavailable' : 'current';
    const text = offline ? '已关闭联网检查。' : state?.failed ? '暂时无法检查更新，请稍后再试。'
      : '未发现可用更新。';
    return { status, current: version, message: helper + ' ' + text } as const;
  }

  async function notice(): Promise<UpdateNotice | undefined> {
    const result = await check();
    if (result.status === 'required') return result;
    if (result.status === 'available') {
      const state = read();
      if (state && !state.notified && state.release?.latest === result.latest) {
        save({ ...state, notified: true });
        return result;
      }
    }
  }
  return { check, notice };
}
