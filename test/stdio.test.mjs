import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { sandbox } from './client.mjs';

test('MCP 2026-07-28 lists tools and inspects the connection over stdio', async t => {
  const site = sandbox();
  t.after(site.remove);
  const { client, call, close } = await site.connect({}, undefined, { pin: '2026-07-28' });
  t.after(close);
  assert.equal(client.getProtocolEra(), 'modern');
  assert.ok((await client.listTools()).tools.some(tool => tool.name === 'canvas_model_3d'));
  assert.equal((await call('canvas_inspect')).structuredContent.code, 'NOT_CONNECTED');
});

test('stdio lists only the canvas tools before connecting and rejects out-of-scope calls', async t => {
  const site = sandbox();
  t.after(site.remove);
  const { client, call, close } = await site.connect();
  t.after(close);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name).sort(), [
    'canvas_commit', 'canvas_connect', 'canvas_create', 'canvas_draw', 'canvas_draw_3d', 'canvas_history', 'canvas_inspect',
    'canvas_layer', 'canvas_model_3d', 'canvas_palette', 'canvas_read', 'canvas_read_3d', 'canvas_render', 'canvas_render_3d', 'canvas_result',
  ]);
  const guidance = client.getInstructions();
  const connect = tools.find(tool => tool.name === 'canvas_connect');
  assert.match(connect.description, /90 seconds/);
  assert.match(connect.description, /browser profile/);
  assert.deepEqual(connect.inputSchema.properties.browserAccess.enum, ['prompt', 'denied']);
  for (const [name, skill] of [
    ['canvas_draw', 'draw-perler-pixel-art'],
    ['canvas_draw_3d', 'design-3d-perler'],
    ['canvas_model_3d', 'design-3d-perler'],
  ]) {
    assert.ok(guidance.includes(skill), 'Missing startup guidance for ' + skill);
    assert.ok(tools.find(tool => tool.name === name).description.includes(skill), name + ' should identify its skill');
  }
  const spatial = tools.find(tool => tool.name === 'canvas_draw_3d');
  const model = tools.find(tool => tool.name === 'canvas_model_3d');
  assert.match(model.description, /previewId/);
  assert.ok(model.inputSchema.properties.forms);
  assert.ok(model.inputSchema.properties.pinFreeZones);
  assert.equal(model.inputSchema.properties.mode, undefined);
  assert.equal(model.annotations.destructiveHint, false);
  assert.match(spatial.description, /model/);
  assert.deepEqual(spatial.inputSchema.properties.model.required, ['name']);
  assert.deepEqual(spatial.inputSchema.properties.model.properties.placement.enum, ['center', 'world']);
  const operations = spatial.inputSchema.properties.ops.items.oneOf;
  const panel = operations.find(op => op.properties.kind.const === 'panel');
  assert.deepEqual(panel.required.slice().sort(), ['kind', 'legend', 'origin', 'plane', 'rows']);
  assert.equal(panel.additionalProperties, false);
  assert.equal(panel.properties.axis, undefined);
  assert.equal(panel.properties.depth, undefined);
  const point = operations.find(op => op.properties.kind.const === 'box').properties.from;
  assert.equal(point.minItems, 3);
  assert.equal(point.maxItems, 3);
  assert.deepEqual(point.items, { type: 'integer', minimum: -127, maximum: 127 });
  for (const tool of tools) {
    assert.equal(tool.inputSchema.type, 'object');
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.equal(tool.annotations.readOnlyHint, !['canvas_commit','canvas_connect','canvas_create','canvas_draw','canvas_draw_3d','canvas_model_3d','canvas_history','canvas_layer'].includes(tool.name));
  }
  for (const [name, args, code, hint] of [
    ['canvas_connect', { url: 'https://example.invalid' }, 'INVALID_INPUT', /input schema/],
    ['canvas_create', { requestId: 'x', projectId: 'private-project-id' }, 'INVALID_INPUT', /input schema/],
    ['canvas_create', { requestId: 'x', width: 1 }, 'INVALID_INPUT', /input schema/],
    ['canvas_layer', { canvasId: 'temp', requestId: 'l1', expectedRevision: 1, action: 'create' }, 'NOT_CONNECTED', /canvas_connect/],
    ['canvas_layer', { canvasId: 'temp', requestId: 'l2', expectedRevision: 1, action: 'select', index: -1 }, 'INVALID_INPUT', /input schema/],
    ['canvas_layer', { canvasId: 'temp', requestId: 'l3', expectedRevision: 1, action: 'create', projectId: 'secret' }, 'INVALID_INPUT', /input schema/],
    ['canvas_history', { canvasId: 'temp', requestId: 'h1', expectedRevision: 1, action: 'undo' }, 'NOT_CONNECTED', /canvas_connect/],
    ['canvas_inspect', {}, 'NOT_CONNECTED', /canvas_connect.*web editor/],
    ['canvas_inspect', { url: 'https://example.invalid' }, 'INVALID_INPUT', /input schema/],
    ['canvas_draw_3d', { canvasId: 't', expectedRevision: 1, requestId: 'p', mode: 'apply',
      ops: [{ kind: 'box', from: [0,0,0], to: [2,3,4], code: 'A1' }] }, 'NOT_CONNECTED', /canvas_connect/],
    ['canvas_draw_3d', { canvasId: 't', expectedRevision: 1, requestId: 'p', mode: 'apply',
      ops: [{ kind: 'cells', points: [[0,0,128]], code: 'A1' }] }, 'INVALID_INPUT', /input schema/],
    ['canvas_draw_3d', { canvasId: 't', expectedRevision: 1, requestId: 'p', mode: 'apply',
      ops: [{ kind: 'box', from: [0,0,0], to: [0,1,2], code: 'A1', projectId: 'private-project-id' }] }, 'INVALID_INPUT', /input schema/],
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

test('model layout is limited to panels or an explicit selection, and rejects unsafe labels', async t => {
  const site = sandbox();
  t.after(site.remove);
  const { call, close } = await site.connect();
  t.after(close);
  const panel = { kind: 'panel', plane: 'xz', origin: [0,0,0], rows: ['a'], legend: { a: 'A1' } };
  const group = { kind: 'group', ids: ['n111111111111', 'n222222222222'] };
  const draw = async (model, ops = [panel, panel]) => (await call('canvas_draw_3d', {
    requestId: 'layout', canvasId: 'test', expectedRevision: 0, mode: 'preview', ops, model,
  })).structuredContent.code;
  const model = { name: '小猫', partNames: ['猫脸', null] };
  assert.equal(await draw(model), 'NOT_CONNECTED');
  assert.equal(await draw({ ...model, placement: 'world' }, [group]), 'NOT_CONNECTED');
  assert.equal(await draw(model, [panel, group]), 'INVALID_INPUT');
  assert.equal(await draw({ name: '猫' }, [{ ...group, ids: group.ids.slice(0, 1) }]), 'INVALID_INPUT');
  for (const patch of [{ name: ' ' }, { name: 'a\nb' }, { partNames: ['a'] }, { partNames: ['a', ' a '] },
    { partNames: [null, 'a'.repeat(65)] }, { placement: 'corner' }, { project: 'other' }]) {
    assert.equal(await draw({ ...model, ...patch }), 'INVALID_INPUT');
  }
});

test('rejects untrusted origins and has no manual pairing command', t => {
  const site = sandbox();
  t.after(site.remove);
  for (const origin of ['http://example.invalid', 'https://user@example.invalid', 'file:///tmp',
    'https://example.invalid/path?q=launch', '*']) {
    assert.throws(() => site.command('serve', '--origin', origin));
  }
  assert.throws(() => site.command('pair', '--origin', 'https://canvas.invalid'));
  assert.throws(() => site.command('attach'));
  assert.deepEqual(readdirSync(site.home), []);
});
