import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { createServer } from 'node:net';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { WebSocket } from 'ws';
import { sandbox } from './client.mjs';
import { testHost, launches, waitFor } from './kit.mjs';

const origin = 'https://canvas.invalid';
test('parallel test sites keep distinct launch targets', async () => {
  const [mock, local] = await Promise.all([testHost(origin), testHost('http://localhost:3172')]);
  assert.notEqual(mock, local);
  assert.ok(readFileSync(mock, 'utf8').includes(origin));
  assert.ok(readFileSync(local, 'utf8').includes('http://localhost:3172'));
});
await build({ entryPoints: ['src/shared.mts'], outfile: 'dist/test-shared.mjs', platform: 'node',
  target: 'node22', packages: 'external', format: 'esm', bundle: true });
const { parseLaunch, exchangeKeys, channelKeys, randomKey, CANVAS_VERSION, SOCKET_PATH, DISCOVERY_PORTS, DISCOVERY_PATH } =
  await import('../dist/test-shared.mjs');

async function discover() {
  const records = await Promise.all(DISCOVERY_PORTS.map(async port => {
    try {
      const url = 'http://127.0.0.1:' + port + DISCOVERY_PATH;
      const response = await fetch(url, { headers: { Origin: origin }, redirect: 'error', signal: AbortSignal.timeout(500) });
      if (response.ok) return { url, setup: await response.json() };
    } catch { /* No helper on this candidate. */ }
  }));
  return records.find(Boolean);
}

async function connectEditor(site, args = {}) {
  const host = await site.connect({}, await testHost(origin));
  assert.equal((await host.call('canvas_connect', args)).structuredContent.status, 'processing');
  assert.equal(launches(site.home).length, 0);
  const { setup } = await discover();
  return { host, setup };
}

const address = setup => 'ws://127.0.0.1:' + setup.port + SOCKET_PATH;

test('installation guidance stays in the client and normal connections never ask for consent', async t => {
  for (const kind of ['2d', '3d']) {
    for (const name of ['canvas_connect', 'canvas_create']) {
      const site = sandbox();
      t.after(site.remove);
      const host = await site.connect({}, await testHost(origin));
      t.after(host.close);
      const creating = name === 'canvas_create';
      const args = creating ? { kind, requestId: 'start' } : { kind, editorRef: '123456abcdef' };
      const first = await host.call(name, args);
      assert.equal(first.structuredContent.status, 'processing');
      assert.match(host.client.getInstructions(), /browserPermission/);
      assert.equal(first.structuredContent.browserPermission, undefined);
      assert.doesNotMatch(first.content[0].text, /设备上的应用|本地网络访问/);
      const poll = creating ? await host.call('canvas_result', { scope: 'create', requestId: 'start' })
        : await host.call('canvas_inspect');
      assert.equal(poll.structuredContent.browserPermission, undefined);
      assert.equal((await host.call(name, args)).structuredContent.browserPermission, undefined);
      assert.equal(launches(site.home).length, creating ? 1 : 0);
    }
  }
});

test('only a pending request with browser evidence can send a single consent notice', async t => {
  const entry = await testHost(origin);
  async function pending(browserAccess) {
    const site = sandbox();
    t.after(site.remove);
    const host = await site.connect({}, entry);
    t.after(host.close);
    const args = { browserAccess, editorRef: '123456abcdef' };
    const connect = async (input = args) => (await host.call('canvas_connect', input)).structuredContent;
    const check = async () => (await host.call('canvas_inspect')).structuredContent;
    const first = await connect();
    assert.equal(first.status, 'processing');
    assert.equal(first.browserPermission, undefined);
    assert.equal((await check()).browserPermission, undefined);
    return { check, connect, first };
  }
  // The user granted access after copying but has not completed the socket handshake.
  const granted = await pending('denied');
  const { setup } = await discover();
  assert.equal(setup.browserAccess, undefined);
  const socket = new WebSocket(address(setup), { origin });
  t.after(() => socket.terminate());
  await once(socket, 'message');
  const unknown = await pending();
  // A fresh prompt from the same tab can clear an earlier permission hint.
  const updated = await pending('denied');
  const retry = await updated.connect({ editorRef: '123456abcdef' });
  assert.equal(retry.status, 'processing');
  await Promise.all(['denied', 'prompt'].map(async access => {
    const { check, connect } = await pending(access);
    // Another profile can discover every offer on this origin without opening the target editor.
    await discover();
    const notice = await waitFor(async () => (await check()).browserPermission, 9000);
    assert.match(notice, access === 'denied' ? /网站设置/ : /允许/);
    assert.equal((await check()).browserPermission, undefined);
    assert.equal((await connect()).browserPermission, undefined);
    assert.equal((await check()).browserPermission, undefined);
  }));
  for (const silent of [granted, unknown, updated]) {
    const result = await silent.check();
    assert.equal(result.state, 'connecting');
    assert.equal(result.browserPermission, undefined);
  }
  const remaining = await unknown.connect();
  assert.ok(remaining.expiresInMs < unknown.first.expiresInMs);
});

for (const platform of ['win32', 'darwin', 'linux']) test(platform + ' passes the whole invitation and rejects failed launches', async t => {
  const outfile = 'dist/test-launch-' + platform + '.mjs';
  await build({ entryPoints: ['src/creation.mts'], outfile, platform: 'node',
    target: 'node22', packages: 'external', format: 'esm', bundle: true, define: { 'process.platform': JSON.stringify(platform) } });
  const { openBrowser } = await import('../' + outfile);
  const url = new URL('http://localhost:3000/design3d/#create3d=v2.example.54321.example');
  let exitCode = 1;
  const launcher = t.mock.method(childProcess, 'spawn', () => {
    const child = Object.assign(new EventEmitter(), { unref() {} });
    queueMicrotask(() => child.emit('exit', exitCode));
    return child;
  });
  syncBuiltinESMExports();
  t.after(() => { launcher.mock.restore(); syncBuiltinESMExports(); });
  await assert.rejects(openBrowser(url));
  exitCode = 0;
  await openBrowser(url);
  const [program, args, options] = launcher.mock.calls[1].arguments;
  assert.equal(options.shell, false);
  assert.equal(options.windowsHide, true);
  if (platform === 'win32') {
    assert.match(program, /powershell\.exe$/i);
    assert.equal(options.env.MAGIC_PERLER_LAUNCH_URL, url.href);
    assert.ok(!args.join(' ').includes(url.hash));
  } else {
    assert.equal(program, platform === 'darwin' ? '/usr/bin/open' : 'xdg-open');
    assert.deepEqual(args, [url.href]);
  }
});

test('fresh desktop opens a single blank editor without setup, credentials or browsing other work', async t => {
  const site = sandbox();
  t.after(site.remove);
  const host = await site.connect({}, await testHost());
  t.after(host.close);
  const args = { requestId: 'new-blank', width: 104, height: 104 };
  const results = await Promise.all([host.call('canvas_create', args), host.call('canvas_create', args)]);
  for (const result of results) {
    assert.equal(result.structuredContent.phase, 'opening');
    assert.doesNotMatch(JSON.stringify(result), /launch|MP1\.|127\.0\.0\.1|https:/);
  }
  const [target] = await waitFor(() => launches(site.home).length && launches(site.home));
  assert.equal(launches(site.home).length, 1);
  const url = new URL(target);
  assert.equal(url.origin, 'https://pindou.ciya.club');
  assert.equal(url.pathname, '/canvas/new');
  assert.equal(url.search, '');
  assert.match(url.hash, /^#create=v2\.[\w-]{36}\.\d{4,5}\.[\w-]{87}$/);
  assert.throws(() => readFileSync(resolve(site.home, 'access.json')), { code: 'ENOENT' });
  const launch = parseLaunch(url.hash);
  assert.equal(parseLaunch(url.hash + '&url=elsewhere'), undefined);
  assert.equal(parseLaunch(url.hash.replace('.' + launch.port + '.', '.443.')), undefined);
  await denied(address(launch), { origin: 'https://foreign.invalid' });
  const ws = new WebSocket(address(launch), { origin: url.origin });
  const { server } = JSON.parse(String((await once(ws, 'message'))[0]));
  const exchange = await exchangeKeys();
  const browser = randomKey();
  const channel = await channelKeys({
    server, browser, port: launch.port, origin: url.origin, binding: await exchange.bind(launch.publicKey),
  }, 'page');
  const data = await channel.seal({ launch: 'different-invitation', pairing: false });
  const closed = once(ws, 'close');
  ws.send(JSON.stringify({ version: CANVAS_VERSION, publicKey: exchange.publicKey, browser, data }));
  await closed;
  assert.equal((await host.call('canvas_result', { requestId: args.requestId, scope: 'create' })).structuredContent.phase, 'opening');
});

test('same server can launch a spatial scene without fabricating a 2D width or accepting an arbitrary origin', async t => {
  const site = sandbox();
  t.after(site.remove);
  const host = await site.connect({}, await testHost(origin));
  t.after(host.close);
  const args = { kind: '3d', requestId: 'model' };
  for (const extra of [{ width: 10, height: 10 }, { origin: 'https://other.invalid' }, { projectId: 'secret' }])
    assert.equal((await host.call('canvas_create', { ...args, ...extra })).structuredContent.code, 'INVALID_INPUT');
  assert.equal((await host.call('canvas_create', args)).structuredContent.phase, 'opening');
  const target = new URL(await waitFor(() => launches(site.home)[0]));
  assert.equal(target.origin, origin);
  assert.equal(target.pathname, '/design3d/');
  assert.equal(parseLaunch(target.hash).kind, '3d');
  assert.equal((await host.call('canvas_create', { requestId: 'model' })).structuredContent.code, 'REQUEST_ID_CONFLICT');
  assert.equal(launches(site.home).length, 1);
});

async function denied(url, options) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, options);
    ws.on('error', () => resolve());
    ws.on('open', () => { ws.close(); reject(Error('unexpected connection')); });
  });
}

async function handshake(setup, override = {}) {
  const ws = new WebSocket(address(setup), { origin });
  const hello = JSON.parse(String((await once(ws, 'message'))[0]));
  const browser = randomKey();
  assert.equal(hello.version, CANVAS_VERSION);
  const exchange = await exchangeKeys();
  const channel = await channelKeys({
    origin, browser, port: setup.port, server: hello.server, binding: await exchange.bind(setup.publicKey),
  }, 'page');
  const data = await channel.seal({ launch: setup.launch, pairing: false });
  const answer = Promise.race([
    once(ws, 'message').then(([frame]) => channel.open(String(frame))),
    once(ws, 'close').then(() => null),
  ]);
  ws.send(JSON.stringify({ version: CANVAS_VERSION, browser, data, publicKey: exchange.publicKey, ...override }));
  return { ws, channel, response: await answer };
}

test('automatic launches use canvas.v2 and reject v1 before granting access', async t => {
  const site = sandbox();
  t.after(site.remove);
  const { host, setup } = await connectEditor(site);
  t.after(host.close);
  assert.equal(CANVAS_VERSION, 'canvas.v2');
  assert.equal(SOCKET_PATH, '/canvas/v2');
  assert.equal(setup.version, 'canvas.v2');
  assert.equal(setup.action, 'connect');
  assert.equal((await fetch((await discover()).url, { headers: { Origin: 'https://other.invalid' } })).status, 404);
  await denied('ws://127.0.0.1:' + setup.port + '/canvas/v1', { origin });
  assert.equal((await handshake(setup, { version: 'canvas.v1' })).response, null);
  assert.equal((await host.call('canvas_inspect')).structuredContent.state, 'connecting');
  assert.equal((await handshake(setup)).response.launch, setup.launch);
});

test('direct connection never opens a page and an explicit create can supersede an unanswered request', async t => {
  const site = sandbox();
  t.after(site.remove);
  const host = await site.connect({}, await testHost(origin));
  t.after(host.close);
  assert.equal((await host.call('canvas_inspect')).structuredContent.code, 'NOT_CONNECTED');
  assert.equal(launches(site.home).length, 0);
  assert.equal((await host.call('canvas_connect', { projectId: 'other' })).structuredContent.code, 'INVALID_INPUT');
  for (const pending of await Promise.all([host.call('canvas_connect'), host.call('canvas_connect')])) {
    assert.equal(pending.structuredContent.status, 'processing');
  }
  assert.ok(await discover());
  assert.equal(launches(site.home).length, 0);
  assert.equal((await host.call('canvas_inspect')).structuredContent.state, 'connecting');
  assert.equal((await host.call('canvas_create', { requestId: 'other' })).structuredContent.phase, 'opening');
  assert.equal(launches(site.home).length, 1);
});

test('an explicit editor reference reaches only its own launch and is never silently replaced', async t => {
  const site = sandbox();
  t.after(site.remove);
  const host = await site.connect({}, await testHost(origin));
  t.after(host.close);
  const editorRef = '9dfd6b21a1b3';
  for (const invalid of ['other', 'https://example.invalid', 'id-123', editorRef + '.extra']) {
    assert.equal((await host.call('canvas_connect', { editorRef: invalid })).structuredContent.code, 'INVALID_INPUT');
  }
  assert.equal(launches(site.home).length, 0);
  assert.equal((await host.call('canvas_connect', { editorRef })).structuredContent.status, 'processing');
  const { setup } = await discover();
  assert.equal(setup.editorRef, editorRef);
  assert.equal((await host.call('canvas_connect', { editorRef })).structuredContent.status, 'processing');
  assert.equal((await host.call('canvas_connect', { editorRef: 'da7532a321bc' })).structuredContent.code, 'SESSION_ACTIVE');
  assert.equal((await host.call('canvas_connect')).structuredContent.code, 'SESSION_ACTIVE');
  assert.equal(launches(site.home).length, 0);
  const { ws, channel } = await handshake(setup);
  assert.equal(await discover(), undefined);
  const closed = once(ws, 'close');
  ws.send(await channel.seal({
    kind: 'ready', editorRef: 'da7532a321bc', canvasId: 'wrong', revision: 1, colorSystem: 'MARD', width: 1, height: 1,
  }));
  await closed;
  assert.equal((await host.call('canvas_inspect')).structuredContent.code, 'NOT_CONNECTED');
});

test('only the launched editor can connect and replaying a packet revokes the session', async () => {
  const site = sandbox();
  const { host, setup } = await connectEditor(site);
  try {
    await host.call('canvas_inspect');
    const url = address(setup);
    await denied(url, {});
    await denied(url, { origin: 'https://foreign.invalid' });
    await denied(url + '?unsafe', { origin });
    await denied(url, { origin, headers: { Host: 'example.invalid' } });
    assert.equal((await handshake({ ...setup, launch: randomKey() })).response, null);
    assert.equal((await handshake(setup, { version: 'wrong' })).response, null);
    assert.equal((await host.call('canvas_inspect')).structuredContent.state, 'connecting');
    const { response, ws, channel } = await handshake(setup);
    assert.equal(response.binding, undefined);
    assert.equal(response.size, null);
    await denied(url, { origin });
    const frame = await channel.seal({
      kind: 'ready', canvasId: 'test', revision: 1, colorSystem: 'MARD', width: 1, height: 1,
    });
    const closed = once(ws, 'close');
    ws.send(frame);
    ws.send(frame);
    await closed;
    assert.equal((await host.call('canvas_inspect')).structuredContent.code, 'NOT_CONNECTED');
    assert.equal(response.launch, setup.launch);
    await denied(url, { origin });
  } finally {
    await host.close();
    site.remove();
  }
});

test('cross-process receipt survives restart without storing artwork or launching twice', async () => {
  const site = sandbox();
  writeFileSync(resolve(site.home, 'access.json'), '{"allowCreate":false}');
  const entry = await testHost();
  const args = { requestId: 'private-id', width: 20, height: 24 };
  let host = await site.connect({}, entry);
  try {
    assert.equal((await host.call('canvas_create', args)).structuredContent.phase, 'opening');
    await waitFor(() => launches(site.home).length > 0);
    await host.close();
    host = await site.connect({}, entry);
    assert.equal((await host.call('canvas_create', args)).structuredContent.code, 'RESULT_UNKNOWN');
    assert.equal((await host.call('canvas_create', { ...args, width: 21 })).structuredContent.code, 'REQUEST_ID_CONFLICT');
    assert.equal((await host.call('canvas_result', { scope: 'create', requestId: args.requestId })).structuredContent.status, 'unknown');
    assert.equal(launches(site.home).length, 1);
    assert.equal((await host.call('canvas_create', { requestId: 'next' })).structuredContent.phase, 'opening');
    assert.equal(readFileSync(resolve(site.home, 'access.json'), 'utf8'), '{"allowCreate":false}');
  } finally {
    await host.close();
    site.remove();
  }
});

test('a rate-limited fourth creation keeps the third canvas connected and its receipt live', async t => {
  const site = sandbox();
  t.after(site.remove);
  const host = await site.connect({}, await testHost(origin));
  t.after(host.close);
  const receipt = requestId => host.call('canvas_result', { scope: 'create', requestId });
  for (const requestId of ['first', 'second', 'third']) {
    const created = await host.call('canvas_create', { requestId, kind: '3d' });
    assert.equal(created.structuredContent.phase, 'opening');
    const { ws, channel } = await handshake(parseLaunch(new URL(launches(site.home).at(-1)).hash));
    const state = { canvasId: 'scene-' + requestId, revision: 1, colorSystem: 'MARD' };
    ws.send(await channel.seal({ kind: 'restoring' }));
    ws.send(await channel.seal({ kind: 'ready3d', ...state }));
    ws.on('message', async raw => {
      const request = await channel.open(String(raw));
      assert.equal(request.name, 'canvas_inspect');
      ws.send(await channel.seal({ kind: 'result', id: request.id, result: {
        ...state, kind: '3d', entry: 'created', state: 'active', total: 0, objects: 0, parts: 0, bounds: null,
        undoOperationId: null, redoOperationId: null, limits: { maxBytes: 1024, maxCells: 64, maxOps: 8, maxSceneCells: 512 },
      } }));
    });
    await waitFor(async () => (await receipt(requestId)).structuredContent.status === 'ready', 2000);
  }
  assert.equal((await receipt('second')).structuredContent.code, 'SESSION_ENDED');
  const rejected = await host.call('canvas_create', { requestId: 'fourth' });
  assert.equal(rejected.structuredContent.code, 'RATE_LIMITED');
  assert.equal(launches(site.home).length, 3);
  const current = (await host.call('canvas_inspect')).structuredContent;
  assert.equal(current.canvasId, 'scene-third', current.code);
  assert.equal((await receipt('third')).structuredContent.canvasId, 'scene-third');
});

test('ending a new canvas drops the live receipt and bounds the deduplication period', async t => {
  await build({ entryPoints: ['src/creation.mts'], outfile: 'dist/test-creation.mjs', platform: 'node',
    target: 'node22', packages: 'external', format: 'esm', bundle: true });
  const { Creations } = await import('../dist/test-creation.mjs');
  const site = sandbox();
  t.after(site.remove);
  const ledger = new Creations(site.home);
  const args = { requestId: 'fresh', width: 21, height: 34 };
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  ledger.reserve(args);
  ledger.progress('restoring');
  ledger.bind({ kind: 'ready', canvasId: 'temporary', revision: 1, width: 21, height: 34, colorSystem: 'MARD' });
  assert.equal(ledger.result('fresh').canvasId, 'temporary');
  ledger.end();
  assert.throws(() => ledger.result('fresh'), /SESSION_ENDED/);
  assert.throws(() => ledger.prior(args), /SESSION_ENDED/);
  assert.throws(() => ledger.prior({ ...args, height: 35 }), /REQUEST_ID_CONFLICT/);
  ledger.reserve({ requestId: 'expired' });
  ledger.end('CANCELLED');
  assert.throws(() => ledger.result('expired'), /CANCELLED/);
  t.mock.timers.tick(24 * 60 * 60 * 1000 + 1000);
  assert.deepEqual(ledger.result('fresh'), { status: 'unknown' });
  assert.deepEqual(ledger.result('expired'), { status: 'unknown' });
  assert.equal(ledger.prior(args), undefined);
});

test('four occupied discovery ports leave the last one usable and exhaustion is recoverable', async t => {
  const site = sandbox();
  t.after(site.remove);
  const host = await site.connect({}, await testHost(origin));
  t.after(host.close);
  const occupied = [];
  for (const port of DISCOVERY_PORTS) {
    const blocker = createServer(socket => socket.destroy());
    blocker.listen(port, '127.0.0.1');
    await once(blocker, 'listening');
    occupied.push(blocker);
    t.after(() => blocker.close());
  }
  assert.equal((await host.call('canvas_connect')).structuredContent.code, 'DISCOVERY_UNAVAILABLE');
  assert.equal((await host.call('canvas_inspect')).structuredContent.code, 'NOT_CONNECTED');
  assert.equal(launches(site.home).length, 0);
  const free = occupied.at(-1);
  free.close();
  await once(free, 'close');
  const result = await host.call('canvas_connect', { kind: '3d' });
  assert.equal(result.structuredContent.status, 'processing');
  const { setup, url } = await discover();
  assert.equal(new URL(url).port, String(DISCOVERY_PORTS.at(-1)));
  assert.equal(setup.kind, '3d');
  for (const extra of [
    { method: 'POST' }, { headers: { origin, forwarded: 'ignored' } },
    { headers: { origin: 'https://pindou.ciya.club' } }, {},
  ]) {
    const rejected = await fetch(url, extra);
    assert.equal(rejected.status, 404);
    assert.equal(rejected.headers.get('access-control-allow-origin'), null);
  }
  assert.notEqual(setup.port, DISCOVERY_PORTS.at(-1));
  assert.equal((await handshake(setup)).response.allowCreate, false);
  assert.equal(launches(site.home).length, 0);
});

test('an occupied preferred port falls back to a bound random socket before opening the canvas', async () => {
  const site = sandbox();
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const host = await site.connect({ CANVAS_TEST_PORT: String(server.address().port) }, await testHost(origin));
  try {
    const result = await host.call('canvas_create', { requestId: 'busy' });
    assert.equal(result.structuredContent.phase, 'opening');
    const setup = parseLaunch(new URL(await waitFor(() => launches(site.home)[0])).hash);
    assert.notEqual(setup.port, server.address().port);
    assert.equal((await handshake(setup)).response.allowCreate, true);
    assert.ok(server.listening);
  } finally {
    server.close();
    await host.close();
    site.remove();
  }
});

test('model recipes use only checked v2 requests, paged colors, one preview, QA and an iso PNG', async t => {
  const site = sandbox();
  t.after(site.remove);
  const { host, setup } = await connectEditor(site, { kind: '3d' });
  t.after(host.close);
  const { ws, channel } = await handshake(setup);
  const stamp = { canvasId: 'recipe', revision: 7 };
  ws.send(await channel.seal({ kind: 'ready3d', ...stamp, colorSystem: 'MARD' }));
  await waitFor(async () => (await host.call('canvas_result', { canvasId: 'wrong', requestId: 'probe' }))
    .structuredContent.code === 'SCOPE_DENIED');
  const args = {
    canvasId: 'recipe', expectedRevision: 7, requestId: 'make', name: '小灯',
    forms: [{ kind: 'box', origin: [0, 0, 0], size: [4, 2, 3], color: '#ff0011' }]
  };
  const state = {
    ...stamp, entry: 'created', state: 'active', kind: '3d', colorSystem: 'MARD', total: 0, objects: 0,
    parts: 0, bounds: null, undoOperationId: null, redoOperationId: null,
    limits: { maxBytes: 262144, maxOps: 64, maxCells: 16384, maxSceneCells: 50000 }
  };
  async function step(name, result) {
    const [frame] = await once(ws, 'message', { signal: AbortSignal.timeout(3000) });
    const request = await channel.open(String(frame));
    assert.equal(request.name, name);
    if (name !== 'canvas_inspect') {
      assert.equal(request.args.canvasId, stamp.canvasId);
      assert.equal(request.args.expectedRevision, stamp.revision);
    }
    const reply = typeof result === 'function' ? result(request.args) : result;
    ws.send(await channel.seal({ kind: 'result', id: request.id, result: reply }));
    return request.args;
  }
  const stale = host.call('canvas_model_3d', args);
  await step('canvas_inspect', { ...state, revision: 8 });
  assert.equal((await stale).structuredContent.code, 'STALE_REVISION');
  const trial = host.call('canvas_model_3d', args);
  await step('canvas_inspect', state);
  await step('canvas_palette', { ...stamp, colors: [{ code: 'X1', hex: '#101010' }], nextCursor: 'next' });
  const second = await step('canvas_palette', { ...stamp, colors: [{ code: 'X2', hex: '#FF0011' }], nextCursor: null });
  assert.equal(second.cursor, 'next');
  const previewId = 'verified';
  await step('canvas_draw_3d', ({ mode, ops, model, requestId }) => {
    assert.equal(mode, 'preview');
    assert.deepEqual(ops.map(op => op.plane), ['xz', 'xz', 'xy']);
    return {
      ...stamp, requestId, status: 'previewed', previewId, expiresInMs: 120000, kind: '3d', total: 24,
      changedCells: 24, beadDelta: 24, parts: 3, model: {
        name: model.name, partNames: model.partNames,
        ids: ['n111111111111', 'n222222222222', 'n333333333333'], groupId: 'n444444444444', offset: [23, 24, 0]
      }
    };
  });
  const qa = await step('canvas_read_3d', { ...stamp, view: 'check', items: [], total: 0, nextCursor: null });
  assert.equal(qa.previewId, previewId);
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const render = await step('canvas_render_3d', { ...stamp, view: 'iso', width: 1, height: 1, total: 24, png });
  assert.equal(render.previewId, previewId);
  const result = await trial;
  assert.equal(result.structuredContent.previewId, previewId);
  const back = host.call('canvas_render_3d', { canvasId: stamp.canvasId, expectedRevision: stamp.revision,
    view: 'back', previewId });
  const camera = await step('canvas_render_3d', { ...stamp, view: 'back', width: 1, height: 1, total: 24, png });
  assert.equal(camera.view, 'back');
  assert.equal((await back).structuredContent.view, 'back');
  assert.equal(result.structuredContent.plan.colors['#FF0011'], 'X2');
  assert.equal(result.content[1].data, png);
  assert.equal(result.structuredContent.png, undefined);
  assert.equal(result.content[2].mimeType, 'image/png');
  const views = Buffer.from(result.content[2].data, 'base64');
  assert.equal(views.toString('ascii', 1, 4), 'PNG');
  assert.ok(views.readUInt32BE(16) > 2 * views.readUInt32BE(20));
  assert.equal(result.structuredContent.viewsPng, undefined);
  assert.equal(result.structuredContent.plan.views.back.visible, 12);
});

test('sends a named model as one editor preview and validates its layout receipt', async t => {
  const site = sandbox();
  t.after(site.remove);
  const { host, setup } = await connectEditor(site, { kind: '3d' });
  t.after(host.close);
  const { ws, channel } = await handshake(setup);
  const stamp = { canvasId: 'model', revision: 1 };
  ws.send(await channel.seal({ kind: 'ready3d', ...stamp, colorSystem: 'MARD' }));
  await waitFor(async () => (await host.call('canvas_result', { canvasId: 'wrong', requestId: 'probe' }))
    .structuredContent.code === 'SCOPE_DENIED');
  const legend = { a: 'A1' };
  const ops = [
    { kind: 'panel', plane: 'xz', origin: [-3, 0, 6], rows: ['.aaaa..', '.aa....'], legend },
    { kind: 'panel', plane: 'xy', origin: [-2, 1, 6], rows: ['aaaa', 'aaaa', 'aaaa'], legend },
  ];
  const args = { canvasId: stamp.canvasId, expectedRevision: 1, requestId: 'test', mode: 'preview', ops,
    model: { name: '展示架' } };
  const message = once(ws, 'message', { signal: AbortSignal.timeout(2500) });
  const pending = host.call('canvas_draw_3d', args);
  const request = await Promise.race([message.then(([frame]) => channel.open(String(frame))), pending]);
  assert.equal(request.name, 'canvas_draw_3d', JSON.stringify(request.structuredContent));
  assert.deepEqual(request.args, args);
  const result = { ...stamp, requestId: 'test', status: 'previewed', previewId: 'trial', expiresInMs: 1000,
    kind: '3d', total: 18, changedCells: 18, beadDelta: 18, parts: 2,
    model: { name: '展示架', ids: ['n111111111111', 'n222222222222'], groupId: 'n333333333333',
      partNames: ['正面', '底板'], offset: [25, 23, -6] } };
  ws.send(await channel.seal({ kind: 'result', id: request.id, result }));
  const preview = (await pending).structuredContent;
  assert.equal(preview.previewId, 'trial');
  assert.deepEqual(preview.model.offset, [25, 23, -6]);
  assert.deepEqual(preview.model.partNames, ['正面', '底板']);
  assert.equal(preview.model.name, '展示架');
  for (const model of [undefined, { ...result.model, ids: [result.model.groupId, result.model.ids[0]] },
    { ...result.model, name: 'unrequested' }, { ...result.model, project: 'unrequested' }]) {
    const event = once(ws, 'message', { signal: AbortSignal.timeout(2500) });
    const retry = host.call('canvas_draw_3d', args);
    const frame = await channel.open(String((await event)[0]));
    ws.send(await channel.seal({ kind: 'result', id: frame.id, result: { ...result, model } }));
    const rejected = await retry;
    assert.equal(rejected.structuredContent.code, 'SCOPE_DENIED');
    assert.doesNotMatch(JSON.stringify(rejected), /unrequested/);
  }
});

test('3D connection validates the requested view, hides unrelated metadata and rejects 2D commands', async t => {
  const site = sandbox();
  t.after(site.remove);
  const { host, setup } = await connectEditor(site, { kind: '3d' });
  t.after(host.close);
  const { ws, channel, response } = await handshake(setup);
  assert.equal(response.kind, '3d');
  assert.equal(response.allowCreate, false);
  ws.send(await channel.seal({ kind: 'ready3d', canvasId: 'spatial', revision: 1, colorSystem: 'MARD' }));
  await waitFor(async () => (await host.call('canvas_result', { canvasId: 'wrong', requestId: 'probe' }))
    .structuredContent.code === 'SCOPE_DENIED');
  const current = { canvasId: 'spatial', expectedRevision: 1 };
  assert.equal((await host.call('canvas_layer', { ...current, requestId: 'wrong', action: 'create' }))
    .structuredContent.code, 'SCOPE_DENIED');
  async function read(result, view = 'cells') {
    const event = once(ws, 'message', { signal: AbortSignal.timeout(2000) });
    const pending = host.call('canvas_read_3d', { ...current, view, limit: 1 });
    const request = await channel.open(String((await event)[0]));
    assert.equal(request.name, 'canvas_read_3d');
    ws.send(await channel.seal({ kind: 'result', id: request.id, result }));
    return pending;
  }
  const bead = { id: 'n123456789abc', code: 'A1', point: [-1, 0, 1] };
  const page = { canvasId: 'spatial', revision: 1, view: 'cells', total: 1, items: [bead], nextCursor: null };
  assert.deepEqual((await read(page)).structuredContent, page);
  const piece = { id: bead.id, parent: null, label: 'P01', labelX: 0, beads: 1, x: 0, y: 0, width: 1, height: 1 };
  const sheet = { number: 1, side: 104, beads: 1, parts: [piece], counts: [{ code: 'A1', count: 1 }] };
  const packed = { ...page, view: 'boards', items: [sheet] };
  assert.deepEqual((await read(packed, 'boards')).structuredContent, packed);
  for (const patch of [{ total: 0 }, { nextCursor: 0 }, { total: 2 }, { items: [{ ...sheet, number: 2 }] },
    { revision: 2 }, { items: [{ ...sheet, beads: 2 }] }, { items: [{ ...sheet, side: 105 }] }]) {
    const reply = await read({ ...packed, ...patch }, 'boards');
    assert.equal(reply.structuredContent.code, 'SCOPE_DENIED');
  }
  const link = { a: bead.id, b: 'n123456789def', kind: 'cross', faces: 8, slots: 1, through: 1 };
  const joints = { ...page, view: 'joints', items: [link] };
  assert.deepEqual((await read(joints, 'joints')).structuredContent, joints);
  for (const patch of [{ name: 'private-label' }, { through: 2 }, { b: bead.id }, { kind: 'edge' }]) {
    const reply = await read({ ...joints, items: [{ ...link, ...patch }] }, 'joints');
    assert.equal(reply.structuredContent.code, 'SCOPE_DENIED');
    assert.doesNotMatch(JSON.stringify(reply), /private-label/);
  }
  for (const patch of [{ name: 'private-label' }, { label: 'private-label' }, { x: 104 }, { labelX: 1 },
    { parent: 'private-label' }]) {
    const wrong = { ...sheet, parts: [{ ...piece, ...patch }] };
    const reply = await read({ ...packed, items: [wrong] }, 'boards');
    assert.equal(reply.structuredContent.code, 'SCOPE_DENIED');
    assert.doesNotMatch(JSON.stringify(reply), /private-label/);
  }
  for (const patch of [{ items: [{ ...bead, gallery: 'private-label' }] }, { items: [bead, bead] },
    { view: 'objects', items: [] }, { canvasId: 'wrong' }]) {
    const reply = await read({ ...page, ...patch });
    assert.equal(reply.structuredContent.code, 'SCOPE_DENIED');
    assert.doesNotMatch(JSON.stringify(reply), /gallery|private-label/);
  }
});

test('bound non-Latin palette is valid, unsolicited metadata is never forwarded', async () => {
  const site = sandbox();
  const { host, setup } = await connectEditor(site);
  try {
    await host.call('canvas_inspect');
    const { ws, channel } = await handshake(setup);
    ws.send(await channel.seal({
      kind: 'ready', canvasId: 'test', revision: 1, colorSystem: '漫漫', width: 1, height: 1,
    }));
    await waitFor(async () => {
      const reply = await host.call('canvas_result', { canvasId: 'unbound', requestId: 'probe' });
      return reply.structuredContent.code === 'SCOPE_DENIED';
    }, 2000);
    const command = once(ws, 'message', { signal: AbortSignal.timeout(2000) });
    const result = host.call('canvas_inspect');
    const request = await channel.open(String((await command)[0]));
    assert.equal(request.name, 'canvas_inspect');
    ws.send(await channel.seal({
      kind: 'result', id: request.id, result: { state: 'paused', gallery: 'private-author-name' },
    }));
    const reply = await result;
    assert.equal(reply.isError, true);
    assert.doesNotMatch(JSON.stringify(reply), /gallery|private-author-name/);
  } finally {
    await host.close();
    site.remove();
  }
});

test('only protocol errors and documented field paths reach the client, including queried receipts', async t => {
  const site = sandbox();
  const { host, setup } = await connectEditor(site);
  t.after(async () => { await host.close(); site.remove(); });
  await host.call('canvas_inspect');
  const { ws, channel } = await handshake(setup);
  ws.send(await channel.seal({
    kind: 'ready', canvasId: 'test', revision: 1, colorSystem: 'MARD', width: 1, height: 1,
  }));
  await waitFor(async () => (await host.call('canvas_result', {
    canvasId: 'unbound', requestId: 'probe',
  })).structuredContent.code === 'SCOPE_DENIED', 2000);

  async function reply(frame) {
    const next = once(ws, 'message', { signal: AbortSignal.timeout(2000) });
    const result = host.call('canvas_result', { canvasId: 'test', requestId: 'sample' });
    const { id } = await channel.open(String((await next)[0]));
    ws.send(await channel.seal({ ...frame, id }));
    return result;
  }
  const unknown = await reply({ kind: 'error', error: { code: 'PRIVATE_LABEL', field: 'author.name' } });
  assert.doesNotMatch(JSON.stringify(unknown), /private.label|author/i);
  assert.equal(unknown.structuredContent.code, 'INTERNAL_ERROR');
  for (const field of ['projectId', 'ops.1.legend.private', 'ops.0.cells.99999999.code', 'ops.0.x.name']) {
    const error = await reply({ kind: 'error', error: { code: 'INVALID_INPUT', field } });
    assert.equal(error.structuredContent.code, 'INVALID_INPUT');
    assert.equal(error.structuredContent.field, undefined);
  }
  const valid = await reply({ kind: 'error', error: { code: 'INVALID_INPUT', field: 'ops.0.cells.1.code' } });
  assert.equal(valid.structuredContent.field, 'ops.0.cells.1.code');
  const missing = await reply({ kind: 'error', error: { code: 'COLOR_NOT_ALLOWED' } });
  assert.equal(missing.structuredContent.code, 'COLOR_NOT_ALLOWED');
  assert.match(missing.structuredContent.message, /canvas_palette.*nextCursor/);
  assert.match(missing.structuredContent.message, /exact/i);
  const rejected = await reply({ kind: 'result', result: { status: 'rejected', receipt: { code: 'PRIVATE_LABEL' } } });
  assert.doesNotMatch(JSON.stringify(rejected), /private.label/i);
  assert.equal(rejected.isError, true);
  const disconnected = once(ws, 'close', { signal: AbortSignal.timeout(2000) });
  const mismatch = await reply({ kind: 'error', error: { code: 'VERSION_MISMATCH' } });
  assert.equal(mismatch.structuredContent.next, 'update');
  assert.match(mismatch.structuredContent.message, /网页报告画布协议不兼容/);
  await disconnected;
  assert.equal((await host.call('canvas_inspect')).structuredContent.code, 'VERSION_MISMATCH');
});

test('the two reusable 31 by 31 drawings match their verified bead counts and silhouettes', async () => {
  const { parseTool } = await import('../dist/test-shared.mjs');
  const sample = name => {
    const source = JSON.parse(readFileSync(new URL('../examples/' + name + '.json', import.meta.url)));
    const input = { ...source, canvasId: 'test', expectedRevision: 1, requestId: name };
    const { mode, ops: [grid] } = parseTool('canvas_draw', input).args;
    assert.equal(mode, 'preview');
    assert.equal(grid.rows.length, 31);
    assert.ok(grid.rows.every(row => row.length === 31));
    const codes = grid.rows.flatMap(row => Array.from(row, c => c === '.' ? null : grid.legend[c]));
    assert.ok(!codes.includes(undefined));
    assert.equal(codes.filter(Boolean).length, 785);
    assert.equal(new Set(codes.filter(Boolean)).size, 12);
    return codes;
  };
  const original = sample('beacon'), night = sample('moonlight');
  assert.deepEqual(original.map(Boolean), night.map(Boolean));
  assert.equal(night.filter((code, i) => code !== original[i]).length, 467);
});
