import { ensure, LIMITS } from '../shared.mts';
import type { SpatialOp } from '../protocol/spatial.ts';
import { voxelize, type Bead, type Design, type Palette, type Point } from './forms.mts';
import { quality } from './quality.mts';
import { projections } from './views.mts';
import { checkSheet, hollow, point, slice, type Sheet } from './sheets.mts';
import { planPins } from './joints.mts';

type Panel = Extract<SpatialOp, { kind: 'panel' }>;
const symbols = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
function panel(beads: Bead[], plane: Panel['plane']): Panel {
  const min: Point = [127, 127, 127], max: Point = [-127, -127, -127];
  for (const bead of beads) point(bead).forEach((v, i) => {
    min[i] = Math.min(v, min[i]);
    max[i] = Math.max(v, max[i]);
  });
  const u = plane === 'yz' ? 1 : 0, v = plane === 'xy' ? 1 : 2;
  const rows = Array.from({ length: max[v] - min[v] + 1 }, () => Array<string>(max[u] - min[u] + 1).fill('.'));
  const legend: Record<string, string> = {};
  const chars = new Map<string, string>();
  for (const bead of beads) {
    const p = point(bead);
    if (!chars.has(bead.code)) {
      const symbol = symbols[chars.size];
      chars.set(bead.code, symbol);
      legend[symbol] = bead.code;
    }
    rows[p[v] - min[v]][p[u] - min[u]] = chars.get(bead.code)!;
  }
  return { kind: 'panel', plane, origin: min, legend, rows: rows.map(row => row.join('')) };
}

function groupSheets(sheets: Sheet[], design: Design) {
  const names = new Set(design.forms.map(form => form.part));
  function automatic(base: string) {
    let name = base;
    for (let i = 2; names.has(name); i++) name = base + ' ' + i;
    return name;
  }
  const support = automatic('连接板'), layer = automatic('层板');
  const groups = new Map<string, number[]>();
  for (const [i, sheet] of sheets.entries()) {
    const start = sheet.values().next().value!.part;
    const name = [...sheet.values()].some(b => b.part !== start) ? support : start ?? layer;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(i);
  }
  const partNames: string[] = [];
  const panels: Panel[] = [];
  const numbers: number[] = [];
  const sections = Array.from(groups, ([name, ids]) => ({
    name, sheets: ids.map((i, n) => {
      partNames.push(name + ' ' + (n + 1));
      numbers[i] = panels.push(panel([...sheets[i].values()], 'xz'));
      return numbers[i];
    }),
  }));
  return { sections, panels, partNames, numbers, pinGroup: automatic('榫销') };
}

function materials(sheets: Sheet[], beads: Bead[], reduce: boolean) {
  if (reduce) {
    const candidate = hollow(sheets, beads);
    const report = quality(candidate.beads);
    if (report.centerInsideBase) return { ...candidate, report };
  }
  return { sheets, beads, report: quality(beads) };
}

export function compileModel(design: Design, palette: Palette) {
  const { beads: solid } = voxelize(design, palette);
  const cut = slice(solid);
  cut.forEach(checkSheet);
  const { layers, pins, criticalPins, criticalSheets } = planPins(cut, design.pinFreeZones);
  layers.forEach(checkSheet);
  const { sheets, beads, report } = materials(layers, solid, design.hollow ?? false);
  const { sections, panels, partNames, numbers, pinGroup } = groupSheets(sheets, design);
  const connectors = pins.map(pin => panel(pin.cells, pin.plane));
  const ops = [...panels, ...connectors];
  const area = ops.reduce((n, op) => n + op.rows.length * op.rows[0].length, 0);
  ensure(area <= LIMITS.maxCells, 'LIMIT_EXCEEDED');
  const joints = pins.map(({ plane, from, ids }, i) => ({
    part: pinGroup + ' ' + (i + 1), sheets: ids.map(id => numbers[id]), from, origin: connectors[i].origin, plane,
  }));
  partNames.push(...joints.map(j => j.part));
  const partGroups = sections.flatMap(section => section.sheets.map(() => section.name));
  partGroups.push(...joints.map(() => pinGroup));
  const singleAnchor = panels.map((_, i) => i + 1).filter(id => joints.filter(pin => pin.sheets.includes(id)).length === 1);
  const { views, viewsPng } = projections(beads, pins, palette);
  return {
    ops, viewsPng, model: { name: design.name, placement: design.placement ?? 'center', partNames,
      ...(sections.length > 1 && { partGroups }) },
    plan: { beads: beads.length, sheets: sheets.length, joints, singleAnchor,
      material: { solid: solid.length, removed: solid.length - beads.length },
      views, criticalPins, criticalSheets: criticalSheets.map(id => numbers[id]).sort((a, b) => a - b),
      sections, ...report }
  };
}
