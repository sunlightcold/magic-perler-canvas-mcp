import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'esbuild';
import { WebSocket } from 'ws';
import { sandbox } from './client.mjs';
import { testHost, launches, waitFor } from './kit.mjs';

const origin = 'https://canvas.invalid';
await build({ entryPoints: ['src/shared.mts'], outfile: 'dist/test-shared.mjs', platform: 'node',
  target: 'node22', packages: 'external', format: 'esm', bundle: true });
const { parsePairing, importBinding, channelKeys, randomKey, CANVAS_VERSION, SOCKET_PATH } =
  await import('../dist/test-shared.mjs');

function permit(site) {
  return parsePairing(site.command('pair', '--origin', origin, '--allow-create'));
}

const address = setup => 'ws://127.0.0.1:' + setup.port + SOCKET_PATH;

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
  const channel = await channelKeys({
    origin, browser, port: setup.port, server: hello.server, binding: await importBinding(setup.secret),
  }, 'page');
  const data = await channel.seal({ launch: null, pairing: true });
  const answer = Promise.race([
    once(ws, 'message').then(([frame]) => channel.open(String(frame))),
    once(ws, 'close').then(() => null),
  ]);
  ws.send(JSON.stringify({ version: CANVAS_VERSION, browser, data, ...override }));
  return { ws, channel, response: await answer };
}

test('no capabilities before mutual authentication and immediate revoke on credentials removal', async () => {
  const site = sandbox();
  const setup = permit(site);
  const host = await site.connect();
  try {
    await host.call('canvas_inspect');
    const url = address(setup);
    await denied(url, {});
    await denied(url, { origin: 'https://foreign.invalid' });
    await denied(url + '?unsafe', { origin });
    await denied(url, { origin, headers: { Host: 'example.invalid' } });
    assert.equal((await handshake({ ...setup, secret: randomKey() })).response, null);
    assert.equal((await handshake(setup, { version: 'wrong' })).response, null);
    assert.equal((await host.call('canvas_inspect')).structuredContent.code, 'NOT_CONNECTED');
    const { response, ws, channel } = await handshake(setup);
    assert.notEqual(response.binding, setup.secret);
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
    site.command('attach');
    await delay(400);
    assert.equal((await handshake(setup)).response, null);
    site.command('forget');
    assert.equal((await host.call('canvas_inspect')).structuredContent.code, 'NOT_CONNECTED');
    await denied(url, { origin });
  } finally {
    await host.close();
    site.remove();
  }
});

test('cross-process receipt survives restart without storing artwork or launching twice', async () => {
  const site = sandbox();
  permit(site);
  const entry = await testHost();
  const args = { requestId: 'private-id', width: 20, height: 24 };
  let host = await site.connect({}, entry);
  try {
    assert.equal((await host.call('canvas_create', args)).structuredContent.phase, 'setup');
    await waitFor(() => launches(site.home).length > 0);
    await host.close();
    host = await site.connect({}, entry);
    assert.equal((await host.call('canvas_create', args)).structuredContent.code, 'RESULT_UNKNOWN');
    assert.equal((await host.call('canvas_create', { ...args, width: 21 })).structuredContent.code, 'REQUEST_ID_CONFLICT');
    assert.equal((await host.call('canvas_result', { scope: 'create', requestId: args.requestId })).structuredContent.status, 'unknown');
    assert.equal(launches(site.home).length, 1);
    const file = resolve(site.home, 'access.json');
    const access = JSON.parse(readFileSync(file, 'utf8'));
    access.attachUntil = Date.now() - 1;
    writeFileSync(file, JSON.stringify(access));
    assert.equal((await host.call('canvas_create', { requestId: 'next' })).structuredContent.code, 'SETUP_REQUIRED');
  } finally {
    await host.close();
    site.remove();
  }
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
  ledger.reserve(args, { pending: false });
  ledger.progress('restoring');
  ledger.bind({ kind: 'ready', canvasId: 'temporary', revision: 1, width: 21, height: 34, colorSystem: 'MARD' });
  assert.equal(ledger.result('fresh').canvasId, 'temporary');
  ledger.end();
  assert.throws(() => ledger.result('fresh'), /SESSION_ENDED/);
  assert.throws(() => ledger.prior(args), /SESSION_ENDED/);
  assert.throws(() => ledger.prior({ ...args, height: 35 }), /REQUEST_ID_CONFLICT/);
  ledger.reserve({ requestId: 'expired' }, { pending: true });
  ledger.end('CANCELLED');
  assert.throws(() => ledger.result('expired'), /CANCELLED/);
  t.mock.timers.tick(24 * 60 * 60 * 1000 + 1000);
  assert.deepEqual(ledger.result('fresh'), { status: 'unknown' });
  assert.deepEqual(ledger.result('expired'), { status: 'unknown' });
  assert.equal(ledger.prior(args), undefined);
});

test('does not launch a browser when another process holds the port', async () => {
  const site = sandbox();
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  site.command('pair', '--origin', origin, '--port', String(server.address().port), '--allow-create');
  const host = await site.connect({}, await testHost());
  try {
    const result = await host.call('canvas_create', { requestId: 'busy' });
    assert.equal(result.structuredContent.code, 'LAUNCH_FAILED');
    assert.equal(launches(site.home).length, 0);
  } finally {
    server.close();
    await host.close();
    site.remove();
  }
});

test('bound non-Latin palette is valid, unsolicited metadata is never forwarded', async () => {
  const site = sandbox();
  const setup = permit(site);
  const host = await site.connect();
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
  const setup = permit(site);
  const host = await site.connect();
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
