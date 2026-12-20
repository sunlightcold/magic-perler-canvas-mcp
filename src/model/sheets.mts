import { ensure, LIMITS } from '../shared.mts';
import { ModelError, type Bead, type Point } from './forms.mts';

export type Sheet = Map<number, Bead>;
export const stride = 512;
const index = (x: number, z: number) => x + stride * z;
export const adjacent = [1, -1, stride, -stride];
export const point = ({ x, y, z }: Bead): Point => [x, y, z];

export function slice(beads: Bead[]) {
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
        for (const step of adjacent) {
          const next = layer.get(p + step);
          if (next && next.part === bead.part) queue.push(p + step);
        }
      }
      if (sheet.size < 4) throw new ModelError('Enlarge the tiny XZ island to at least 2 by 2 or merge it into its neighbor.', point(sheet.get(seed)!));
      sheets.push(sheet);
      ensure(sheets.length <= LIMITS.maxOps, 'LIMIT_EXCEEDED');
    }
  }
  return sheets;
}

// Iterative low-link search: deleting any one bead must leave the ironed sheet connected.
export function weakPoint(sheet: Sheet) {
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
      return sheet.get(parent?.p ?? p)!;
    }
  }
  if (time.size !== sheet.size) return sheet.values().next().value!;
}

export function checkSheet(sheet: Sheet) {
  const weak = weakPoint(sheet);
  if (weak) throw new ModelError('Widen the one-bead bridge or shorten the unsupported tip on this XZ sheet.', point(weak));
}

// A large cut can isolate a pin collar. Subdivide rejected cuts, leaving
// load paths between the collar and the perimeter. Five subdivisions bound
// the work to 63 connectivity checks per sheet, independently of its area.
function lighten(sheet: Sheet, core: Bead[], depth = 0) {
  if (!core.length) return;
  for (const b of core) sheet.delete(index(b.x, b.z));
  if (!weakPoint(sheet)) return;
  for (const b of core) sheet.set(index(b.x, b.z), b);
  if (depth === 5 || core.length === 1) return;
  const axis = depth % 2 ? 'z' : 'x';
  core.sort((a, b) => a[axis] - b[axis]);
  const middle = Math.floor(core.length / 2);
  lighten(sheet, core.slice(0, middle), depth + 1);
  lighten(sheet, core.slice(middle), depth + 1);
}

export function hollow(sheets: Sheet[], beads: Bead[]) {
  const plane = stride * stride;
  const key = ({ x, y, z }: Bead) => index(x, z) + y * plane;
  const solid = new Set(beads.map(key));
  const removed = new Set<Bead>();
  const result = sheets.map(sheet => {
    // The complete 3×3 neighborhood excludes the outside edge and protects
    // the full rim of each slot. The two depth checks preserve both faces.
    const core: Bead[] = [];
    for (const [p, b] of sheet) {
      const id = key(b);
      if (solid.has(id - plane) && solid.has(id + plane) &&
        [-stride, 0, stride].every(d => sheet.has(p + d - 1) && sheet.has(p + d) && sheet.has(p + d + 1)))
        core.push(b);
    }
    const shell = new Map(sheet);
    lighten(shell, core);
    for (const b of core) if (!shell.has(index(b.x, b.z))) removed.add(b);
    return shell;
  });
  return { sheets: result, beads: beads.filter(bead => !removed.has(bead)) };
}
