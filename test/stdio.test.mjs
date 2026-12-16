import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { sandbox } from './client.mjs';

test('MCP 2026-07-28 lists nine tools and inspects the connection over stdio', async t => {
  const site = sandbox();
  t.after(site.remove);
  const { client, call, close } = await site.connect({}, undefined, { pin: '2026-07-28' });
  t.after(close);
  assert.equal(client.getProtocolEra(), 'modern');
  assert.equal((await client.listTools()).tools.length, 9);
  assert.equal((await call('canvas_inspect')).structuredContent.code, 'NOT_CONNECTED');
});

test('stdio lists only the canvas tools before pairing and rejects out-of-scope calls', async t => {
  const site = sandbox();
  t.after(site.remove);
  const { client, call, close } = await site.connect();
  t.after(close);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name).sort(), [
    'canvas_commit', 'canvas_create', 'canvas_draw', 'canvas_history', 'canvas_inspect',
    'canvas_palette', 'canvas_read', 'canvas_render', 'canvas_result',
  ]);
  for (const tool of tools) {
    assert.equal(tool.inputSchema.type, 'object');
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.equal(tool.annotations.readOnlyHint, !['canvas_commit','canvas_create','canvas_draw','canvas_history'].includes(tool.name));
  }
  for (const [name, args, code, hint] of [
    ['canvas_create', { requestId: 'create' }, 'SETUP_REQUIRED', /--allow-create/],
    ['canvas_create', { requestId: 'x', projectId: 'private-project-id' }, 'INVALID_INPUT', /input schema/],
    ['canvas_create', { requestId: 'x', width: 1 }, 'INVALID_INPUT', /input schema/],
    ['canvas_inspect', {}, 'NOT_CONNECTED', /connect.*web editor/],
    ['canvas_inspect', { url: 'https://example.invalid' }, 'INVALID_INPUT', /input schema/],
    ['gallery_list', {}, 'SCOPE_DENIED', /current connection/],
  ]) {
    const result = await call(name, args);
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.code, code);
    assert.match(result.structuredContent.message, hint);
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
    assert.doesNotMatch(JSON.stringify(result), /private-project-id|https:|\.mjs|\.ts/);
  }
  assert.deepEqual(readdirSync(site.home), []);
});

test('pairing requires an explicit trusted web origin, no MCP arguments control it', t => {
  const site = sandbox();
  t.after(site.remove);
  for (const origin of ['http://example.invalid', 'https://user@example.invalid', 'file:///tmp',
    'https://example.invalid/path?q=launch', '*']) {
    assert.throws(() => site.command('pair', '--origin', origin));
  }
  const code = site.command('pair', '--origin', 'https://canvas.invalid');
  assert.match(code, /MP1\.\d{4,5}\.[A-Za-z0-9_-]{43}/);
  assert.equal(statSync(site.home + '/access.json').mode & 0o077, 0);
  assert.throws(() => site.command('pair', '--origin', 'https://other.invalid'));
  site.command('forget');
  assert.deepEqual(readdirSync(site.home), []);
});
