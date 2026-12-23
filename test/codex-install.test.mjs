import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { sandbox } from './client.mjs';
import { codexHost, isolatedCodexOptions } from './codex.mjs';

test('Codex installs the verified file in a temporary profile and discovers it without overrides', async t => {
  const binary = process.env.CANVAS_CODEX_BIN;
  assert.ok(binary && isAbsolute(binary), 'Set CANVAS_CODEX_BIN to the absolute Codex CLI path');
  const site = sandbox();
  t.after(site.remove);
  const manifest = JSON.parse(readFileSync('install.json'));
  const directory = join(site.home, '画布 MCP');
  mkdirSync(directory);
  const entry = join(directory, manifest.asset);
  copyFileSync(join('dist/release', manifest.asset), entry);
  assert.equal(createHash('sha256').update(readFileSync(entry)).digest('hex'), manifest.sha256);

  const opts = isolatedCodexOptions(site.home);
  assert.equal(opts.env.CODEX_HOME, join(site.home, 'codex-home'));
  assert.equal(opts.env.HOME, site.home);
  const settings = join(opts.env.CODEX_HOME, 'config.toml');
  writeFileSync(settings, 'check_for_update_on_startup = false\n', { flag: 'wx' });
  const mcp = (...args) => execFileSync(binary, ['mcp', ...args], {
    ...opts, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000,
  });
  const server = manifest.serverName;
  assert.deepEqual(JSON.parse(mcp('list', '--json')), []);
  const args = [entry, 'serve', '--offline'];
  mcp('add', server, '--', process.execPath, ...args);
  try {
    const { transport, enabled } = JSON.parse(mcp('get', server, '--json'));
    assert.equal(enabled, true);
    assert.equal(transport.type, 'stdio');
    assert.equal(transport.command, process.execPath);
    assert.deepEqual(transport.args, args);
    const host = await codexHost(site.home);
    try {
      assert.deepEqual(host.tools.sort(), [...manifest.tools].sort());
      const skills = Object.values(manifest.skills);
      const installed = async () => (await host.listSkills()).filter(skill =>
        skill.enabled && skills.some(expected => expected.name === skill.name));
      assert.deepEqual(await installed(), []);
      for (const { path, sha256 } of skills.flatMap(skill => [skill, ...skill.references])) {
        const source = join('dist/release', path);
        assert.equal(createHash('sha256').update(readFileSync(source)).digest('hex'), sha256);
        const target = join(opts.env.CODEX_HOME, path);
        mkdirSync(dirname(target), { recursive: true });
        copyFileSync(source, target);
      }
      assert.deepEqual((await installed()).map(skill => skill.name).sort(), ['design-3d-perler', 'draw-perler-pixel-art']);
      const inspect = await host.call('canvas_inspect');
      assert.equal(inspect.structuredContent.code, 'NOT_CONNECTED');
    } finally {
      await host.close();
    }
  } finally {
    mcp('remove', server);
  }
  assert.deepEqual(JSON.parse(mcp('list', '--json')), []);
  assert.match(readFileSync(settings, 'utf8'), /^check_for_update_on_startup = false/m);
});

test('Codex receives the optional notice and refuses writes after a mandatory update', async t => {
  const manifest = JSON.parse(readFileSync('install.json'));
  const entry = join(process.cwd(), 'dist/release', manifest.asset);
  const site = sandbox(entry);
  let host;
  t.after(async () => {
    // Windows keeps the test directory locked while it is the host's cwd.
    await host?.close();
    site.remove();
  });
  const opts = isolatedCodexOptions(site.home);
  const preload = new URL('./mock-release.mjs', import.meta.url).href;
  const nodeArgs = ['--import', preload, entry];
  execFileSync(process.env.CANVAS_CODEX_BIN, ['mcp', 'add', manifest.serverName, '--',
    process.execPath, ...nodeArgs, 'serve', '--home', site.home], { ...opts, stdio: 'pipe', timeout: 20000 });
  host = await codexHost(site.home);
  const inspect = await host.call('canvas_inspect');
  assert.equal(inspect.structuredContent.code, 'NOT_CONNECTED');
  assert.equal(inspect.structuredContent.update.status, 'available');
  assert.match(inspect.content[0].text, /请告知用户/);
  assert.doesNotMatch(inspect.content[0].text, /private release text|canvas\.invalid/);
  assert.equal((await host.call('canvas_inspect')).structuredContent.update, undefined);
  assert.throws(() => execFileSync(process.execPath, [...nodeArgs, 'check-update', '--home', site.home], {
    ...opts, env: { ...opts.env, CANVAS_TEST_RELEASE: 'required' }, encoding: 'utf8', stdio: 'pipe',
  }), error => error.status === 2 && error.stdout.includes('INSTALL.md'));
  const result = await host.call('canvas_create', { requestId: 'no-write' });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.code, 'VERSION_MISMATCH');
  assert.equal(result.structuredContent.next, 'update');
  assert.equal(result.structuredContent.update.status, 'required');
});
