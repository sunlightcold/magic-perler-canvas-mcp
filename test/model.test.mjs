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
  assert.ok(plan.support.margin < 0);
});

test('measures the nearest support edge in bead pitches across the full footprint', () => {
  const { plan } = verify([solid([10, 6, 7], [-6, -2, 4])]);
  assert.deepEqual(plan.support, { center: [-1.5, 0.5], contacts: 60, margin: 2.5 });
});

test('equivalent seats spread the two pins across a wide plinth', () => {
  const { plan } = verify([solid([19, 5, 5], [-9, 0, 0])]);
  const x = plan.joints.map(joint => joint.origin[0]);
  assert.ok(Math.min(...x) < -4 && Math.max(...x) > 4);
  assert.deepEqual(plan.criticalSheets, []);
  assert.equal(plan.joints.length, 2);
  assert.deepEqual(plan.criticalPins, []);
});

test('both cells of a pin avoid protected details in local XZ even off the origin', () => {
  const forms = [solid([17, 4, 10], [-8, 2, 8])];
  const zone = { x: -4, z: 8, width: 9, height: 10 };
  const design = modelSchema.parse({ ...base, forms, pinFreeZones: [zone] });
  const { plan } = compileModel(design, palette);
  assert.equal(plan.joints.length, 2);
  assert.deepEqual(plan.criticalPins, []);
  for (const { origin: [x], plane } of plan.joints) {
    assert.ok(x > 4 || x + Number(plane === 'xy') < -4);
  }
  const blocked = { ...design, pinFreeZones: [{ ...zone, x: -8, width: 17 }] };
  assert.throws(() => compileModel(blocked, palette), error => error.hint?.includes('pinFreeZones'));
});

test('both guides contain a working starter design', () => {
  for (const guide of ['TOOLS.md', 'TOOLS.en.md']) {
    const examples = [...readFileSync(guide, 'utf8').matchAll(/```json\n([\s\S]*?)\n```/g)].map(m => JSON.parse(m[1]));
    const example = modelSchema.parse(examples.find(item => item.forms));
    const { plan } = compileModel(example, palette);
    assert.ok(plan.material.removed > 0);
    assert.equal(plan.beads + plan.material.removed, verify(example.forms).plan.beads);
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

test('adjacent sections stay separate on a shared support and painted details inherit their section', () => {
  const { model, plan } = verify([
    { ...solid([8, 1, 7]), part: '左翼' },
    { ...solid([8, 1, 7], [8, 0, 0]), part: '右翼' },
    { ...solid([16, 2, 7], [0, 1, 0]), part: '机身' },
    pattern(['bb', 'bb'], [2, 0, 3]),
  ]);
  assert.equal(plan.sheets, 4);
  assert.deepEqual(model.partNames.slice(0, 4), ['左翼 1', '右翼 1', '机身 1', '机身 2']);
  assert.deepEqual(plan.sections, [
    { name: '左翼', sheets: [1] }, { name: '右翼', sheets: [2] }, { name: '机身', sheets: [3, 4] }
  ]);
  assert.deepEqual(model.partGroups, ['左翼', '右翼', '机身', '机身', ...plan.joints.map(() => '榫销')]);
  assert.ok(plan.joints.some(pin => pin.sheets.includes(1) && pin.sheets.includes(3)));
  assert.ok(plan.joints.some(pin => pin.sheets.includes(2) && pin.sheets.includes(3)));
});

test('a section named after a connector keeps its own labels and subgroup', () => {
  const { model, plan } = verify([
    { ...solid([8, 2, 8]), part: '榫销' },
    { ...solid([8, 2, 8], [10, 0, 0]), part: '装配榫销' },
    { ...solid([18, 2, 8], [0, 2, 0]), part: '榫销 2' }
  ]);
  assert.equal(new Set(model.partNames).size, model.partNames.length);
  assert.equal(new Set(model.partGroups).size, 4);
  assert.ok(plan.joints.length > 1);
});

test('a custom section name does not absorb unnamed sheets or a shared support', () => {
  for (const part of ['连接板', '层板']) {
    const { plan } = verify([
      { ...solid([16, 5, 8]), part },
      solid([12, 5, 10], [2, 0, 8]),
    ]);
    assert.equal(plan.sections.length, 3);
    assert.equal(plan.sections.find(s => s.name === part).sheets.length, 4);
    assert.deepEqual(plan.sections.map(s => s.sheets.length).sort(), [1, 4, 4]);
  }
});

test('automatic fillets trim the corners of broad boxes and keep later surface art sharp', () => {
  const box = { ...solid([12, 6, 10]), round: true };
  const { plan, ops } = verify([box, pattern(['bbbb', 'bbbb'], [4, 0, 4])]);
  assert.deepEqual(plan.size, [12, 6, 10]);
  assert.equal(plan.counts.A3, 8);
  assert.ok(plan.beads < 720);
  assert.ok(ops[0].rows[0].startsWith('.'));
  assert.ok(ops[0].rows.at(-1).endsWith('.'));
  assert.deepEqual(plan.singleAnchor, []);
  assert.equal(verify([solid([12, 6, 10])]).plan.beads, 720);
});

test('pin positions prefer uninterrupted color over a contrasting face detail', () => {
  const design = [solid([14, 5, 10]), pattern(['bbbbbbbbbbbbbb', 'bbbbbbbbbbbbbb'], [0, 0, 1])];
  const { plan } = verify(design);
  assert.deepEqual(plan.singleAnchor, []);
  assert.equal(plan.joints.length, 2);
  for (const pin of plan.joints) {
    assert.ok(pin.origin[2] >= 4);
    assert.equal(pin.from, 'back');
  }
});

test('hollowing cuts only the core and preserves the surface, pin seats and base support', () => {
  const design = modelSchema.parse({ ...base, forms: [solid([16, 9, 14])], hollow: true });
  const { plan, ops } = compileModel(design, palette);
  assert.equal(plan.material.solid, 2016);
  assert.equal(plan.material.removed, 2016 - plan.beads);
  assert.ok(plan.material.removed > 800);
  assert.equal(plan.counts.A2, plan.beads);
  assert.equal(plan.centerInsideBase, true);
  assert.deepEqual(plan.singleAnchor, []);
  const sheets = ops.slice(0, 9);
  for (const [y, { rows }] of sheets.entries()) {
    const pins = plan.joints.flatMap(({ origin: [x, , z], plane }) =>
      [[x, z], [x + Number(plane === 'xy'), z + Number(plane === 'yz')]]);
    const isPin = (x, z) => pins.some(([i, j]) => i === x && j === z);
    for (let z = 0; z < 14; z++) for (let x = 0; x < 16; x++) {
      const rim = pins.some(([i, j]) => Math.abs(i - x) <= 1 && Math.abs(j - z) <= 1);
      if (rim || x === 0 || x === 15 || y === 0 || y === 8 || z === 0 || z === 13)
        assert.equal(rows[z][x] === '.', isPin(x, z));
    }
  }
  const thin = compileModel({ ...design, forms: [solid([12, 2, 10])] }, palette);
  assert.equal(thin.plan.material.removed, 0);
  assert.equal(thin.plan.beads, 240);
});

test('front, right and mirrored back assess only the nearest beads and flag visible pin ends', () => {
  const forms = [solid([10, 4, 8]), pattern(['bb', 'bb'], [2, 0, 4])];
  const { plan } = verify(forms);
  const { front, right, back } = plan.views;
  assert.equal(front.visible, 80);
  assert.equal(right.visible, 32);
  assert.equal(back.visible, 80);
  assert.equal(front.colors, 2);
  assert.equal(right.colors, 1);
  assert.equal(back.colors, 1);
  assert.equal(front.pinBeads, 4);
  assert.equal(right.pinBeads, 0);
  assert.equal(back.pinBeads, 4);
  assert.deepEqual(front.exposedPins, [1, 2]);
});

test('a compact rounded foot receives a second seat when two separated slots fit', () => {
  const { plan } = verify([{ ...solid([7, 4, 8]), round: true }]);
  assert.equal(plan.joints.length, 2);
  assert.deepEqual(plan.singleAnchor, []);
});

test('a joint between two independently anchored sections also gets redundancy when space permits', () => {
  function link(height) {
    return verify([solid([9, 2, height]), solid([17, 1, height], [0, 2, 0]),
      solid([17, 1, height], [10, 3, 0]), solid([9, 2, height], [18, 4, 0])]).plan;
  }
  const wide = link(10);
  const bridges = wide.joints.filter(pin => pin.sheets.includes(3) && pin.sheets.includes(4));
  assert.equal(bridges.length, 2);
  assert.deepEqual(wide.criticalPins, []);
  const narrow = verify([solid([3, 2, 4])]).plan;
  assert.deepEqual(narrow.criticalPins, [1]);
});

test('a decorative border does not lure the first pin into the only space for a pair', () => {
  const { plan } = verify([{ ...solid([7, 4, 8]), round: true },
    pattern(['.aaa.', 'aaaaa', 'aaaaa', 'aaaaa', 'aaaaa', '.aaa.'], [1, 0, 1])]);
  assert.deepEqual(plan.criticalPins, []);
  assert.equal(plan.joints.length, 2);
});

test('shared front layers cover redundant rear pin ends without weakening the assembly', () => {
  const { plan } = verify([solid([21, 2, 10]), solid([10, 4, 10], [0, 2, 0]),
    solid([10, 4, 10], [11, 2, 0])]);
  assert.equal(plan.joints.length, 4);
  assert.deepEqual(plan.criticalPins, []);
  assert.deepEqual(plan.singleAnchor, []);
  assert.equal(plan.views.front.pinBeads, 4);
  assert.equal(plan.views.back.pinBeads, 8);
  assert.equal(plan.joints.filter(pin => pin.origin[1] === 1 && pin.from === 'back').length, 2);
});

test('a curved shell keeps ribs to its internal pin collars instead of filling the whole layer', () => {
  const forms = [solid([23, 12, 23], [0, 0, 0], 'A2', 'ellipsoid')];
  const full = compileModel({ ...base, forms }, palette);
  const light = compileModel({ ...base, forms, hollow: true }, palette);
  assert.ok(light.plan.material.removed > 1100);
  assert.deepEqual(light.plan.joints, full.plan.joints);
  assert.deepEqual(light.viewsPng, full.viewsPng);
  assert.equal(light.plan.centerInsideBase, true);
  assert.deepEqual(light.plan.criticalPins, []);
});

test('pattern rounding shaves unsupported tips but preserves intentional cuts and narrow bridges for review', () => {
  const rows = ['....b....', 'aaaaaaaaa', 'aaaaaaaaa', 'aaaaaaaaa', 'aaaaaaaaa', 'aaaaaaaaa'];
  assert.throws(() => compileModel({ ...base, forms: [pattern(rows, [0, 0, 0], 3)] }, palette), { code: 'INVALID_GEOMETRY' });
  const rounded = { ...pattern(rows, [0, 0, 0], 3), round: true };
  const { plan } = verify([rounded]);
  assert.deepEqual(plan.size, [9, 3, 5]);
  assert.equal(plan.beads, 135);
  const bridge = ['aaa.aaa', 'aaabaaa', 'aaa.aaa'];
  assert.throws(() => compileModel({ ...base, forms: [{ ...pattern(bridge, [0, 0, 0], 2), round: true }] }, palette),
    { code: 'INVALID_GEOMETRY' });
  const cut = { ...pattern(['.h.', 'hhh', 'hhh'], [1, 0, 1]), round: true };
  const { beads } = voxelize({ ...base, forms: [solid([10, 3, 8]), cut] }, palette);
  assert.equal(beads.length, 233);
});

test('touching sections that would fall apart share an interior support chosen from their geometry', () => {
  const { model, plan, ops } = verify([
    { ...solid([16, 5, 8]), part: '灯座' },
    { ...solid([12, 5, 10], [2, 0, 8]), part: '灯罩' }
  ]);
  assert.equal(plan.sheets, 9);
  assert.deepEqual(plan.criticalPins, []);
  assert.deepEqual(plan.singleAnchor, []);
  assert.equal(model.partNames.filter(name => name.startsWith('灯座 ')).length, 4);
  assert.equal(model.partNames.filter(name => name.startsWith('灯罩 ')).length, 4);
  const support = model.partNames.indexOf('连接板 1') + 1;
  assert.deepEqual(plan.criticalSheets, [support]);
  assert.equal(ops[support - 1].origin[1], 2);
  assert.equal(plan.joints.filter(j => j.sheets.includes(support)).length, 4);
});

test('two continuous ribs keep named sections connected if one rib fails', () => {
  const forms = [solid([14, 1, 16], [0, 1, 0]), solid([14, 1, 16], [0, 3, 0])];
  for (const y of [0, 2, 4]) {
    forms.push({ ...solid([14, 1, 8], [0, y, 0]), part: '底座' },
      { ...solid([14, 1, 8], [0, y, 8]), part: '主体' });
  }
  const { plan } = verify(forms);
  assert.deepEqual(plan.criticalSheets, []);
  assert.deepEqual(plan.criticalPins, []);
});

test('three adjoining named sections share one sound center layer with no duplicate panels', () => {
  const { plan, model } = verify([
    { ...solid([8, 3, 10]), part: '左' },
    { ...solid([8, 3, 10], [8, 0, 0]), part: '右' },
    { ...solid([16, 3, 8], [0, 0, 10]), part: '上' },
  ]);
  assert.equal(plan.sheets, 7);
  assert.equal(model.partNames.filter(name => name.startsWith('连接板')).length, 1);
  assert.deepEqual(plan.criticalPins, []);
});

test('the editor lists each named section together and pin references point to the actual panels', () => {
  const { model, plan, ops } = verify([
    { ...solid([8, 2, 8]), part: '左耳' },
    { ...solid([8, 2, 8], [10, 0, 0]), part: '右耳' },
    { ...solid([18, 2, 8], [0, 2, 0]), part: '头部' }
  ]);
  assert.deepEqual(model.partNames.slice(0, 6), ['左耳 1', '左耳 2', '右耳 1', '右耳 2', '头部 1', '头部 2']);
  for (const pin of plan.joints) for (const [k, id] of pin.sheets.entries()) {
    const { rows, origin } = ops[id - 1];
    assert.equal(origin[1], pin.origin[1] + k);
    assert.equal(rows[pin.origin[2] - origin[2]][pin.origin[0] - origin[0]], '.');
  }
});

test('colors removed with the hidden core no longer produce a lost contrast warning', () => {
  const forms = [solid([16, 9, 14], [0, 0, 0], 'X2'), solid([2, 2, 2], [8, 3, 7], '#ffffff')];
  const { plan } = compileModel({ ...base, forms, hollow: true }, palette);
  assert.deepEqual(plan.colors, { X2: 'X2' });
  assert.deepEqual(plan.mergedColors, []);
});
