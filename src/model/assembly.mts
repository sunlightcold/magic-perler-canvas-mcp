import { ensure, LIMITS } from '../shared.mts';
import type { SpatialOp } from '../protocol/spatial.ts';
import { ModelError, voxelize, type Bead, type Design, type Palette, type Point } from './forms.mts';
import { quality } from './quality.mts';

type Sheet = Map<number, Bead>;
const stride = 512;
const index = (x: number, z: number) => x + stride * z;
const adjacent = [1, -1, stride, -stride];
const point = ({ x, y, z }: Bead): Point => [x, y, z];

function slice(beads: Bead[]) {
  const layers = new Map<number, Sheet>();
  for (const bead of beads) {
    if (!layers.has(bead.y)) layers.set(bead.y, new Map());
    layers.get(bead.y)!.set(index(bead.x, bead.z), bead);
  }
  const sheets: Sheet[] = [];
  for (const layer of layers.values()) {
    for (const seed of layer.keys()) {
      const sheet: Sheet = new Map();
      const queue = [seed];
      for (const p of queue) {
        const bead = layer.get(p);
        if (!bead) continue;
        sheet.set(p, bead);
        layer.delete(p);
        for (const step of adjacent) if (layer.has(p + step)) queue.push(p + step);
      }
      if (sheet.size < 4) throw new ModelError('Enlarge the tiny XZ island to at least 2 by 2 or merge it into its neighbor.', point(sheet.get(seed)!));
      sheets.push(sheet);
      ensure(sheets.length <= LIMITS.maxOps, 'LIMIT_EXCEEDED');
    }
  }
  return sheets;
}

// Iterative low-link search: deleting any one bead must leave the ironed sheet connected.
function checkSheet(sheet: Sheet) {
  const time = new Map<number, number>(), low = new Map<number, number>();
  const stack: { p: number; next: number; children: number }[] = [];
  function visit(p: number) {
    low.set(p, time.size);
    time.set(p, time.size);
    stack.push({ p, next: 0, children: 0 });
  }
  visit(sheet.keys().next().value!);
  while (stack.length) {
    const frame = stack.at(-1)!;
    const parent = stack.at(-2);
    const { p } = frame;
    if (frame.next < adjacent.length) {
      const q = p + adjacent[frame.next++];
      if (!sheet.has(q) || q === parent?.p) continue;
      if (!time.has(q)) { frame.children++; visit(q); }
      else low.set(p, Math.min(low.get(p)!, time.get(q)!));
      continue;
    }
    stack.pop();
    if (parent) low.set(parent.p, Math.min(low.get(parent.p)!, low.get(p)!));
    if (parent ? stack.length > 1 && low.get(p)! >= time.get(parent.p)! : frame.children > 1) {
      const weak = sheet.get(parent?.p ?? p)!;
      throw new ModelError('Widen the one-bead bridge or shorten the unsupported tip on this XZ sheet.', point(weak));
    }
  }
  ensure(time.size === sheet.size, 'INVALID_GEOMETRY');
}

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

type Slot = { p: number; step: number; ids: number[]; rim: number[]; from: 'front' | 'back' };
function slots(sheets: Sheet[]) {
  // Require a complete one-bead rim around each two-cell mortise, including its corners.
  const ranges = new Map<number, { min: number; max: number }>();
  for (const sheet of sheets) for (const [p, { y }] of sheet) {
    const range = ranges.get(p);
    if (range) range.max = y;
    else ranges.set(p, { min: y, max: y });
  }
  const candidates: Slot[] = [];
  for (const step of [stride, 1]) {
    const last = new Map<number, Slot>();
    const cross = step === 1 ? stride : 1;
    for (const [id, sheet] of sheets.entries()) for (const [p, { y }] of sheet) {
      const rim = [-1, 0, 1, 2].flatMap(k => [-1, 0, 1].map(j => p + k * step + j * cross));
      if (!rim.every(q => sheet.has(q))) continue;
      const prev = last.get(p);
      if (prev && sheets[prev.ids.at(-1)!].get(p)!.y === y - 1) prev.ids.push(id);
      else {
        const slot: Slot = { p, step, ids: [id], rim, from: 'front' };
        last.set(p, slot);
        candidates.push(slot);
      }
    }
  }
  return candidates.filter(slot => {
    const { p, step, ids } = slot;
    if (ids.length < 2) return false;
    const start = sheets[ids[0]].get(p)!.y, end = sheets[ids.at(-1)!].get(p)!.y;
    if ([p, p + step].every(q => ranges.get(q)!.min === start)) return true;
    slot.from = 'back';
    return [p, p + step].every(q => ranges.get(q)!.max === end);
  }).sort((a, b) => b.ids.length - a.ids.length);
}

// Reserve slots for the most constrained component first. Plan before cutting:
// a broad sheet may have many alternatives while its neighbor has just one.
function connections(sheets: Sheet[], options: Slot[]) {
  const cuts = sheets.map(() => new Set<number>());
  const selected: Slot[] = [];
  let budget = 2_000_000;
  let loose = 0, partLimit = false;
  function search(groups: number[]): boolean {
    if (groups.every(g => g === groups[0])) return true;
    if (sheets.length + selected.length >= LIMITS.maxOps) {
      partLimit = true;
      return false;
    }
    const choices = new Map<number, Slot[]>();
    for (const group of groups) choices.set(group, []);
    for (const slot of options) {
      budget -= slot.ids.length;
      if (budget < 0) throw new ModelError('Too many competing pin paths. Simplify the overlaps.', undefined, 'LIMIT_EXCEEDED');
      const joined = new Set(slot.ids.map(id => groups[id]));
      if (joined.size === 1 || slot.ids.some(id => slot.rim.some(q => cuts[id].has(q)))) continue;
      for (const group of joined) choices.get(group)!.push(slot);
    }
    // Don't exhaust the search budget trying arrangements within disconnected islands.
    const reachable = new Set([groups[0]]);
    for (const group of reachable) {
      for (const option of choices.get(group)!) {
        for (const id of option.ids) reachable.add(groups[id]);
      }
    }
    if (reachable.size !== choices.size) {
      loose = groups.findIndex(group => !reachable.has(group));
      return false;
    }
    const [group, candidates] = [...choices].sort((a, b) => a[1].length - b[1].length)[0];
    for (const slot of candidates) {
      const joined = new Set(slot.ids.map(id => groups[id]));
      for (const id of slot.ids) cuts[id].add(slot.p).add(slot.p + slot.step);
      selected.push(slot);
      if (search(groups.map(g => joined.has(g) ? group : g))) return true;
      selected.pop();
      for (const id of slot.ids) {
        cuts[id].delete(slot.p);
        cuts[id].delete(slot.p + slot.step);
      }
    }
    return false;
  }
  if (search(sheets.map((_, i) => i))) return selected;
  if (partLimit) throw new ModelError('Reduce depth or simplify separate islands to fit 64 parts.', undefined, 'LIMIT_EXCEEDED');
  throw new ModelError('No clear pin path. Overlap adjoining XZ sheets by a solid 3×4 or 4×3 area and leave one Y end clear.',
    point(sheets[loose].values().next().value!));
}

function join(sheets: Sheet[]) {
  const pins: { panel: Panel; from: Slot['from']; sheets: number[] }[] = [];
  const anchors = sheets.map(() => [] as Bead[]);
  const options = slots(sheets);
  function insert({ p, step, ids, from }: Slot) {
    const cells: Bead[] = [];
    for (const id of ids) {
      const sheet = sheets[id];
      anchors[id].push(sheet.get(p)!);
      cells.push(sheet.get(p)!, sheet.get(p + step)!);
      sheet.delete(p);
      sheet.delete(p + step);
    }
    pins.push({ panel: panel(cells, step === 1 ? 'xy' : 'yz'), from, sheets: ids.map(id => id + 1) });
  }
  connections(sheets, options).forEach(insert);
  // Only use remaining material for secondary anchors.
  for (const slot of options) {
    if (sheets.length + pins.length >= LIMITS.maxOps) break;
    const { ids, p, rim } = slot;
    if (ids.every(id => anchors[id].length >= 2)) continue;
    if (ids.some(id => !rim.every(q => sheets[id].has(q)))) continue;
    const a = sheets[ids[0]].get(p)!;
    if (ids.some(id => anchors[id].some(b => (a.x - b.x) ** 2 + (a.z - b.z) ** 2 < 16))) continue;
    insert(slot);
  }
  return pins;
}

export function compileModel(design: Design, palette: Palette) {
  const { beads, colors } = voxelize(design, palette);
  const sheets = slice(beads);
  if (sheets.length < 2) throw new ModelError('Add depth along Y (at least 2) or draw a single panel with canvas_draw_3d.');
  sheets.forEach(checkSheet);
  const pins = join(sheets);
  sheets.forEach(checkSheet);
  const ops = [...sheets.map(sheet => panel([...sheet.values()], 'xz')), ...pins.map(pin => pin.panel)];
  const area = ops.reduce((n, op) => n + op.rows.length * op.rows[0].length, 0);
  ensure(area <= LIMITS.maxCells, 'LIMIT_EXCEEDED');
  const partNames = [...sheets.map((_, i) => '层板 ' + (i + 1)), ...pins.map((_, i) => '榫销 ' + (i + 1))];
  const singleAnchor = sheets.map((_, i) => i + 1).filter(id => pins.filter(pin => pin.sheets.includes(id)).length === 1);
  const joints = pins.map(({ panel, from, sheets }, i) => ({
    part: partNames[partNames.length - pins.length + i], sheets, from, origin: panel.origin, plane: panel.plane,
  }));
  return {
    ops, model: { name: design.name, placement: design.placement ?? 'center', partNames },
    plan: { beads: beads.length, sheets: sheets.length, joints, singleAnchor, colors, ...quality(beads, colors) }
  };
}
