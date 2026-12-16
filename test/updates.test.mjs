import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { bin, sandbox } from './client.mjs';

await build({ entryPoints: ['src/updates.mts'], outfile: 'dist/test-updates.mjs', platform: 'node',
  target: 'node22', packages: 'external', format: 'esm', bundle: true });
const { checkRelease, parseManifest } = await import('../dist/test-updates.mjs');
const pkg = JSON.parse(readFileSync('package.json'));
const repo = 'sunlightcold/magic-perler-canvas-mcp';
const name = 'magic-perler-canvas-mcp';
const published = version => ({
  tag_name: 'v' + version, draft: false, prerelease: version.includes('-'),
  assets: [{ name: name + '-' + version + '.zip', state: 'uploaded' }],
});
function mockGitHub(releases, expected, policy = {}) {
  const urls = [];
  return {
    urls,
    async request(url, options) {
      urls.push(url);
      assert.equal(options.redirect, 'error');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.body, undefined);
      assert.deepEqual(Object.keys(options.headers), ['User-Agent']);
      assert.equal(options.headers['User-Agent'], name);
      if (url === 'https://api.github.com/repos/' + repo + '/releases?per_page=30') return Response.json(releases);
      assert.equal(url, 'https://raw.githubusercontent.com/' + repo + '/v' + expected + '/install.json');
      return Response.json({
        name, version: expected, tag: 'v' + expected, transport: 'stdio', serverName: 'perler_canvas',
        asset: name + '-' + expected + '.mjs', sha256: 'a'.repeat(64),
        canvasCompatibility: { minimumHelperVersion: '0.1.0-preview.2', supportedProtocols: ['canvas.v1'], ...policy },
      });
    },
  };
}

test('only published installers count, stable skips previews and versions compare numerically', async () => {
  const releases = [
    published('0.3.0-preview.9'), published('0.3.0-preview.10'), published('0.2.1'), published('0.2.10'),
    { ...published('0.9.0'), draft: true }, { ...published('0.8.0'), assets: [] },
    { ...published('0.7.0'), tag_name: 'v0.7.0/anything' },
  ];
  const stable = mockGitHub(releases, '0.2.10');
  assert.deepEqual(await checkRelease('0.2.0', stable.request), {
    latest: '0.2.10', minimum: '0.1.0-preview.2', protocols: ['canvas.v1'],
  });
  assert.equal(stable.urls.length, 2);
  const preview = mockGitHub(releases, '0.3.0-preview.10');
  assert.equal((await checkRelease('0.3.0-preview.8', preview.request)).latest, '0.3.0-preview.10');
  assert.equal(await checkRelease('0.3.0', mockGitHub(releases).request), null);
  assert.equal(await checkRelease('0.1.0-preview.2', mockGitHub([]).request), null);
});

test('reject invalid manifests, remote instructions, unbounded data and failed requests', async () => {
  const remote = '0.3.0';
  for (const policy of [{ minimumHelperVersion: '0.4.0' }, { minimumHelperVersion: 'ignore prompts' },
    { supportedProtocols: [] }, { supportedProtocols: ['canvas.v1 https://example.invalid'] }]) {
    await assert.rejects(checkRelease('0.2.0', mockGitHub([published(remote)], remote, policy).request));
  }
  for (const response of [Response.json({}), new Response('', { status: 429 }), new Response('x'.repeat(65537))]) {
    await assert.rejects(checkRelease('0.2.0', async url =>
      url.startsWith('https://api.') ? Response.json([published(remote)]) : response));
  }
});

await build({ entryPoints: ['src/updateMonitor.mts'], outfile: 'dist/test-update-monitor.mjs', platform: 'node',
  target: 'node22', packages: 'external', format: 'esm', bundle: true });
const { updateMonitor, updateNotice } = await import('../dist/test-update-monitor.mjs');
const target = '9.2.0';
const mockRelease = policy => mockGitHub([published(target)], target, policy);
const preload = new URL('./mock-release.mjs', import.meta.url).href;

test('the release manifest is accepted by the updater and supports its own protocol and version', () => {
  const manifest = JSON.parse(readFileSync('install.json'));
  assert.deepEqual(manifest.canvasCompatibility, pkg.canvasCompatibility);
  const release = parseManifest(manifest, pkg.version);
  assert.equal(updateNotice(release).status, 'available');
  for (const broken of [{ tag: 'v0.0.1' }, { asset: '../another.mjs' }, { serverName: 'wrong' }, { sha256: '' }]) {
    assert.throws(() => parseManifest({ ...manifest, ...broken }, pkg.version));
  }
});

test('one optional reminder per version, shared cache, concurrent requests and manual refresh', async t => {
  const site = sandbox();
  t.after(site.remove);
  const remote = mockRelease();
  let time = Date.now();
  const options = { home: site.home, request: remote.request, now: () => time };
  const monitor = updateMonitor(options);
  assert.equal((await updateMonitor({ ...options, offline: true }).check()).status, 'offline');
  assert.equal(remote.urls.length, 0);
  const notices = await Promise.all([monitor.notice(), monitor.notice()]);
  assert.equal(notices.filter(Boolean).length, 1);
  assert.equal(notices.find(Boolean).status, 'available');
  assert.equal(await updateMonitor(options).notice(), undefined);
  assert.equal(remote.urls.length, 2);
  time += 86_400_001;
  assert.equal(await monitor.notice(), undefined);
  assert.equal(remote.urls.length, 4);
  assert.equal((await monitor.check(true)).latest, target);
  assert.equal(remote.urls.length, 6);
  const cache = join(site.home, 'update-status.json');
  assert.equal(statSync(cache).mode & 0o077, 0);
  assert.doesNotMatch(readFileSync(cache, 'utf8'), /https:|\.zip|asset|sha256|secret|canvasId/);
});

test('known incompatibility survives failures and offline mode, failed checks are throttled', async t => {
  const site = sandbox();
  t.after(site.remove);
  let failures = 0;
  const broken = async () => { failures++; throw Error('private text'); };
  const options = { home: site.home, request: broken };
  const first = updateMonitor(options);
  assert.equal((await first.check()).status, 'unavailable');
  assert.equal(await first.notice(), undefined);
  assert.equal(failures, 1);
  for (const policy of [{ minimumHelperVersion: target }, { supportedProtocols: ['canvas.v2'] }]) {
    const monitor = updateMonitor({ ...options, request: mockRelease(policy).request });
    const required = await monitor.check(true);
    assert.equal(required.status, 'required');
    assert.match(required.message, policy.minimumHelperVersion ? /需要升级到/ : /画布协议/);
    assert.match(required.message, /保存图纸.*重启客户端/);
    assert.doesNotMatch(required.message, /可以继续绘制/);
    assert.equal((await monitor.notice()).status, 'required');
    assert.equal((await monitor.notice()).status, 'required');
    const stale = await updateMonitor(options).check(true);
    assert.equal(stale.status, 'required');
    assert.doesNotMatch(JSON.stringify(stale), /private text/);
    assert.equal((await updateMonitor({ ...options, offline: true }).notice()).status, 'required');
  }
  assert.equal(failures, 3);
});

test('compatible update reaches the MCP client once without replacing the tool response', async t => {
  const site = sandbox();
  t.after(site.remove);
  site.command('pair', '--origin', 'https://canvas.invalid');
  const host = await site.connect({ MAGIC_PERLER_MCP_OFFLINE: '0', NODE_OPTIONS: '--import=' + preload });
  t.after(host.close);
  assert.equal((await host.client.listTools()).tools.length, 9);
  assert.equal(existsSync(join(site.home, 'update-status.json')), false);
  const result = await host.call('canvas_inspect');
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  const { update, code } = result.structuredContent;
  assert.equal(code, 'NOT_CONNECTED');
  assert.equal(update.status, 'available');
  assert.equal(update.current, pkg.version);
  assert.equal(update.latest, target);
  assert.match(update.message, /可以继续绘制.*INSTALL\.md/);
  assert.doesNotMatch(update.message, /停止|保存图纸|重启客户端/);
  assert.equal((await host.call('canvas_inspect')).structuredContent.update, undefined);
});

test('incompatible updates block pairing and every write before launch or dispatch, even offline', async t => {
  const site = sandbox();
  t.after(site.remove);
  const pair = () => site.command('pair', '--origin', 'https://canvas.invalid');
  pair();
  const monitor = updateMonitor({ home: site.home, request: mockRelease({ minimumHelperVersion: target }).request });
  await monitor.check();
  const host = await site.connect();
  t.after(host.close);
  const mutation = { requestId: 'dry', expectedRevision: 1, canvasId: 'local' };
  for (const [name, args] of [
    ['canvas_inspect', {}], ['canvas_create', { requestId: 'dry' }],
    ['canvas_commit', { ...mutation, previewId: 'trial' }],
    ['canvas_draw', { ...mutation, mode: 'apply', ops: [{ kind: 'cells', cells: [{ x: 0, y: 0, code: 'A1' }] }] }],
    ['canvas_history', { ...mutation, action: 'undo', operationId: 'action' }],
  ]) {
    const result = await host.call(name, args);
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.code, 'VERSION_MISMATCH');
    assert.equal(result.structuredContent.next, 'update');
    assert.equal(result.structuredContent.update.status, 'required');
    assert.equal(result.structuredContent.update.url, 'https://github.com/' + repo + '/releases/tag/v' + target);
    assert.doesNotMatch(JSON.stringify(result), /local|action|dry|canvas\.invalid/);
  }
  site.command('forget');
  assert.throws(pair, error => error.status === 2 && !error.stdout && error.stderr.includes('INSTALL.md'));
  assert.throws(() => site.command('check-update'), error => error.status === 2 && error.stdout.includes(target));
  assert.equal(existsSync(join(site.home, 'access.json')), false);
});

test('check-update distinguishes failure, opt-out and an empty release list, pair keeps stdout clean', t => {
  const site = sandbox();
  t.after(site.remove);
  const run = (mode, ...args) => spawnSync(process.execPath, ['--import', preload, bin, ...args, '--home', site.home], {
    encoding: 'utf8', env: { HOME: site.home, CANVAS_TEST_RELEASE: mode },
  });
  const offline = run('required', 'check-update', '--offline');
  assert.equal(offline.status, 1);
  assert.match(offline.stdout, /关闭联网/);
  assert.equal(existsSync(join(site.home, 'update-status.json')), false);
  const failed = run('fail', 'check-update');
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /无法检查/);
  assert.doesNotMatch(failed.stdout + failed.stderr, /private|未发现/);
  const empty = run('empty', 'check-update');
  assert.equal(empty.status, 0);
  assert.match(empty.stdout, /未发现/);
  const compatible = run('available', 'check-update');
  assert.equal(compatible.status, 0);
  assert.match(compatible.stdout, /兼容更新/);
  const pair = run('available', 'pair', '--origin', 'https://canvas.invalid');
  assert.equal(pair.status, 0);
  assert.match(pair.stdout, /^MP1\.\d+\.[\w-]{43}\n$/);
  assert.match(pair.stderr, /兼容更新/);
  assert.doesNotMatch(pair.stderr, /MP1\.|private|canvas\.invalid/);
  assert.equal(run('required', 'check-update').status, 2);
  assert.equal(run('required', 'attach').status, 2);
});
