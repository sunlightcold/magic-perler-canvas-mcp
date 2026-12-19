import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

await build({
  stdin: {
    contents: "export * from './src/model/assembly.mts'; export * from './src/model/forms.mts'; export {previewModel} from './src/model/preview.mts'; export {parseTool, CanvasError} from './src/shared.mts';",
    resolveDir: process.cwd()
  }, outfile: 'dist/test-model.mjs', platform: 'node', target: 'node22', packages: 'external', format: 'esm', bundle: true
});
const { compileModel, modelSchema, parseTool, voxelize, previewModel, CanvasError } = await import('../dist/test-model.mjs');
const palette = [{ code: 'X1', hex: '#FFFFFF44' }, { code: 'X3', hex: '#eeeeee' }, { code: 'X2', hex: '#EEEEEE' },
{ code: 'A3', hex: '#121428' }, { code: 'A2', hex: '#FF8020' }];
const base = { name: '云灯', requestId: 'trial', canvasId: 'current', expectedRevision: 1 };
const solid = (size, origin = [0, 0, 0], color = 'A2', kind = 'box') => ({ kind, origin, size, color });
const pattern = (rows, origin = [0, 0, 0], depth = 1) =>
  ({ kind: 'pattern', origin, depth, rows, legend: { a: '#ffffff', b: 'A3', h: 'erase' } });

function verify(forms) {
  const design = modelSchema.parse({ ...base, forms });
  const output = compileModel(design, palette);
  assert.deepEqual(compileModel(design, [...palette].reverse()), output);
  const { ops, model, plan } = output;
  const { canvasId, expectedRevision, requestId } = base;
  parseTool('canvas_draw_3d', { canvasId, expectedRevision, requestId, ops, model, mode: 'preview' });
  const { beads } = voxelize(design, palette);
  assert.equal(beads.length, plan.beads);
  const source = new Map(beads.map(b => [[b.x, b.y, b.z].join(), b.code]));
  const assembled = new Map();
  for (const [i, op] of ops.entries()) {
    const [x, y, z] = op.origin;
    for (const [v, row] of op.rows.entries()) for (let u = 0; u < row.length; u++) {
      if (row[u] === '.') continue;
      const p = op.plane === 'xz' ? [x + u, y, z + v] : op.plane === 'yz' ? [x, y + u, z + v] : [x + u, y + v, z];
      if (i >= plan.sheets) {
        const { from } = plan.joints[i - plan.sheets];
        const direction = from === 'front' ? -1 : 1;
        for (let j = p[1]; Math.abs(j) <= 127; j += direction)
          assert.ok(!assembled.has([p[0], j, p[2]].join()) || assembled.get([p[0], j, p[2]].join()) === i);
      }
      assert.ok(!assembled.has(p.join()));
      assembled.set(p.join(), i);
      assert.equal(op.legend[row[u]], source.get(p.join()));
    }
  }
  assert.equal(assembled.size, source.size);
  return output;
}

test('the packaged robot has two or more anchors per sheet and its mass projects inside the feet', () => {
  const { forms } = JSON.parse(readFileSync('examples/red-bot.json', 'utf8'));
  const { plan } = verify(forms);
  assert.deepEqual(plan.size, [22, 10, 27]);
  assert.equal(plan.beads, 3836);
  assert.equal(plan.sheets, 14);
  assert.equal(plan.joints.length, 8);
  assert.equal(Object.values(plan.counts).reduce((a, b) => a + b), 3836);
  assert.deepEqual(plan.singleAnchor, []);
  assert.equal(plan.centerInsideBase, true);
  assert.ok(plan.mergedColors.length);
});

test('a top-heavy overhang outside its feet triggers the balance warning', () => {
  const { plan } = verify([solid([4, 4, 3]), solid([16, 4, 8], [0, 0, 3])]);
  assert.equal(plan.centerInsideBase, false);
});

test('both guides contain a working starter design', () => {
  for (const guide of ['TOOLS.md', 'TOOLS.en.md']) {
    const examples = [...readFileSync(guide, 'utf8').matchAll(/```json\n([\s\S]*?)\n```/g)].map(m => JSON.parse(m[1]));
    const example = modelSchema.parse(examples.find(item => item.forms));
    verify(example.forms);
  }
});

test('ordered solids, raised surface art and cutouts preserve every bead through assembly', () => {
  const { plan } = verify([solid([15, 5, 11]), solid([3, 5, 3], [6, 0, 4], 'erase'),
  pattern(['aabb', 'aabb', 'bbaa', 'bbaa'], [1, -1, 1])]);
  assert.equal(plan.beads, 15 * 5 * 11 - 45 + 16);
  assert.equal(plan.colors['#FFFFFF'], 'X2');
  assert.ok(plan.joints.length >= 2);
  const { beads } = voxelize({ ...base, forms: [pattern(['ab', 'ba'])] }, palette);
  assert.deepEqual(beads.map(b => b.code), ['A3', 'X2', 'X2', 'A3']);
});
test('rounded and cylindrical forms vary by slice, with spaced anchors on broad faces', () => {
  const sphere = verify([solid([13, 7, 11], [0, 0, 0], '#E86C31', 'ellipsoid')]);
  assert.equal(sphere.plan.sheets, 7);
  assert.ok(sphere.plan.beads < 13 * 7 * 11);
  const drum = verify([solid([16, 8, 9], [-4, 3, 0], '#FF7020', 'cylinder')]);
  assert.equal(drum.plan.sheets, 8);
  assert.deepEqual(verify([solid([12, 4, 8])]).plan.singleAnchor, []);
});
test('both pin orientations work and single-anchor sheets are disclosed', () => {
  for (const [size, plane] of [[[3, 2, 4], 'yz'], [[4, 2, 3], 'xy']]) {
    const { plan } = verify([solid(size)]);
    assert.deepEqual(plan.singleAnchor, [1, 2]);
    assert.equal(plan.joints[0].plane, plane);
  }
});
test('separate front islands can attach to the same continuous back', () => {
  const { plan } = verify([solid([12, 2, 6]), solid([4, 1, 6], [4, 0, 0], 'erase')]);
  assert.equal(plan.sheets, 3);
  assert.ok(plan.joints.length >= 2);
});

test('a wide sheet leaves the only viable pin slot for a narrow neighbor', () => {
  const forms = [solid([7, 1, 4], [1, 0, 0]), solid([8, 1, 4], [0, 1, 0]), solid([3, 1, 4], [0, 2, 0])];
  for (const direction of [1, -1]) {
    const { plan } = verify(forms.map(form => ({ ...form, origin: [form.origin[0], form.origin[1] * direction, 0] })));
    assert.ok(plan.joints.some(pin => pin.sheets.includes(1) && pin.sheets.includes(2)));
    assert.ok(plan.joints.some(pin => pin.sheets.includes(2) && pin.sheets.includes(3)));
  }
});

test('discarded colors do not trigger a lost contrast warning', () => {
  const old = solid([8, 1, 4], [0, 0, 0], '#FF801F');
  for (const forms of [[old, solid([8, 2, 4])],
    [solid([8, 2, 4]), { ...old, origin: [0, 2, 0] }, solid([8, 1, 4], [0, 2, 0], 'erase')]]) {
    const { plan } = verify(forms);
    assert.deepEqual(plan.mergedColors, []);
    assert.deepEqual(plan.colors, { A2: 'A2' });
  }
  assert.deepEqual(verify([solid([8, 2, 4]), old]).plan.mergedColors, ['A2']);
});
test('reject weak sheets, hidden gaps, invalid colors and excess work before drawing', () => {
  const fail = (forms, code) => assert.throws(() => compileModel(modelSchema.parse({ ...base, forms }), palette), { code });
  fail([solid([3, 3, 3])], 'INVALID_GEOMETRY');
  fail([solid([7, 3, 5]), solid([7, 2, 5], [0, 4, 0])], 'INVALID_GEOMETRY');
  // Thousands of pin choices inside each block cannot bridge the gap between them.
  fail([solid([40, 2, 40]), solid([40, 2, 40], [50, 0, 0])], 'INVALID_GEOMETRY');
  fail([pattern(['aaa.aaa', 'aaaaaaa', 'aaa.aaa'], [0, 0, 0], 3)], 'INVALID_GEOMETRY');
  fail([solid([5, 3, 5], [0, 0, 0], 'B0')], 'COLOR_NOT_ALLOWED');
  fail([pattern(['aaaa', 'aaa'])], 'INVALID_INPUT');
  fail([pattern(['aaax', 'aabb'])], 'INVALID_INPUT');
  fail([solid([6, 3, 5], [125, 0, 0])], 'OUT_OF_BOUNDS');
  fail([solid([80, 8, 80])], 'LIMIT_EXCEEDED');
  fail([solid([5, 70, 5])], 'LIMIT_EXCEEDED');
  assert.ok(!modelSchema.safeParse({ ...base, forms: [solid([4, 2, 3])], mode: 'apply' }).success);
});

test('only an unavailable renderer can degrade to a checked preview without a PNG', async () => {
  const design = { ...base, forms: [solid([4, 2, 3])] };
  const preview = (fail, items = [], cursor = null) => {
    const bridge = {
      call: async ({ name }) => {
        switch (name) {
          case 'canvas_inspect': return { state: 'active', kind: '3d', revision: 1, canvasId: 'current' };
          case 'canvas_palette': return { revision: 1, colors: palette, nextCursor: cursor };
          case 'canvas_draw_3d': return { status: 'previewed', revision: 1, previewId: 'trial', beadDelta: 24, model: { ids: ['new'] } };
          case 'canvas_read_3d': return { revision: 1, nextCursor: null, items };
          case 'canvas_render_3d': throw new CanvasError(fail);
          default: assert.fail(name);
        }
      }
    };
    return previewModel(bridge, design, new AbortController().signal);
  };
  const trial = await preview('INTERNAL_ERROR', [{ id: 'unrelated' }]);
  assert.equal(trial.previewId, 'trial');
  assert.equal(trial.renderError, 'INTERNAL_ERROR');
  assert.equal(trial.png, undefined);
  await assert.rejects(preview('STALE_REVISION'), { code: 'STALE_REVISION' });
  await assert.rejects(preview('CANCELLED'), { code: 'CANCELLED' });
  await assert.rejects(preview('INTERNAL_ERROR', [{ id: 'new' }]), { code: 'INVALID_GEOMETRY' });
  await assert.rejects(preview('INTERNAL_ERROR', [], 'cycle'), { code: 'LIMIT_EXCEEDED' });
});
