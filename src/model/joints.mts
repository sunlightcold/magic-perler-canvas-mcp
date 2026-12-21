import { LIMITS } from '../shared.mts';
import { ModelError, type Bead, type Design } from './forms.mts';
import { adjacent, point, stride, weakPoint, type Sheet } from './sheets.mts';

type Slot = {
  p: number; step: number; ids: number[]; rim: number[]; from: 'front' | 'back';
  x: number; z: number; exposure: number;
};
const distance2 = (a: Slot, b: Slot) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
function slots(sheets: Sheet[], zones: NonNullable<Design['pinFreeZones']>) {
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
    for (const [id, sheet] of sheets.entries()) for (const [p, { x, y, z }] of sheet) {
      if (zones.some(area => x < area.x + area.width && x + Number(step === 1) >= area.x &&
        z < area.z + area.height && z + Number(step === stride) >= area.z)) continue;
      const rim = [-1, 0, 1, 2].flatMap(k => [-1, 0, 1].map(j => p + k * step + j * cross));
      if (!rim.every(q => sheet.has(q))) continue;
      const prev = last.get(p);
      if (prev && sheets[prev.ids.at(-1)!].get(p)!.y === y - 1) prev.ids.push(id);
      else {
        const slot: Slot = { p, step, ids: [id], rim, from: 'front', exposure: 0,
          x: x + (step === 1 ? 0.5 : 0), z: z + (step === stride ? 0.5 : 0) };
        last.set(p, slot);
        candidates.push(slot);
      }
    }
  }
  return candidates.filter(slot => {
    const { p, step, ids } = slot;
    if (ids.length < 2) return false;
    const first = sheets[ids[0]], last = sheets[ids.at(-1)!];
    const ends = [p, p + step].map(q => ranges.get(q)!);
    const front = ends.filter(range => range.min === first.get(p)!.y).length;
    const back = ends.filter(range => range.max === last.get(p)!.y).length;
    if (back === 2) slot.from = 'back';
    else if (front < 2) return false;
    // Prefer covered ends, then uniform patches. Weight the main face above the back.
    const detail = (face: Sheet) => Number(slot.rim.some(q => face.get(q)!.code !== face.get(p)!.code))
      + Number(face.get(p + step)!.code !== face.get(p)!.code);
    slot.exposure = 4 * front * (1 + detail(first)) + back * (1 + detail(last));
    return true;
  }).sort((a, b) => b.ids.length - a.ids.length || a.exposure - b.exposure);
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
    // On a small patch, a central first cut can rule out every second seat.
    const leavesRoom = (a: Slot) => candidates.some(b => distance2(a, b) >= 8);
    if (!leavesRoom(candidates[0])) {
      const pair = candidates.findIndex(leavesRoom);
      if (pair > 0) candidates.unshift(...candidates.splice(pair, 1));
    }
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
  throw new ModelError('No clear pin path. Overlap adjoining XZ sheets by a solid 3×4 or 4×3 area outside any pinFreeZones and leave one Y end clear.',
    point(sheets[loose].values().next().value!));
}

function pinGroups(count: number, pins: Pick<Slot, 'ids'>[], skip?: Slot) {
  const groups = Array.from({ length: count }, (_, id) => id);
  for (const pin of pins) {
    if (pin === skip) continue;
    const label = groups[pin.ids[0]];
    if (pin.ids.every(id => groups[id] === label)) continue;
    const joined = new Set(pin.ids.map(id => groups[id]));
    for (let j = 0; j < count; j++) if (joined.has(groups[j])) groups[j] = label;
  }
  return groups;
}

// A through-cut between named sections can separate an otherwise sound
// assembly. Keep one common sheet across a wide seam, preferring inner layers.
function supportSections(layers: Sheet[], options: Slot[]) {
  const groups = pinGroups(layers.length, options);
  if (groups.every(id => id === groups[0])) return layers;
  const seams = new Map<number, { a: number; b: number; y: number; width: number }>();
  const owner = new Map<number, number>();
  const first = layers[0].values().next().value!.y;
  const last = layers.at(-1)!.values().next().value!.y;
  let depth = first;
  for (const [b, sheet] of layers.entries()) {
    const y = sheet.values().next().value!.y;
    if (depth !== y) { owner.clear(); depth = y; }
    for (const p of sheet.keys()) {
      for (const step of adjacent) {
        const a = owner.get(p + step);
        if (a === undefined || groups[a] === groups[b]) continue;
        const key = a * LIMITS.maxOps + b;
        const seam = seams.get(key) ?? { a, b, y, width: 0 };
        seam.width++;
        seams.set(key, seam);
      }
      owner.set(p, b);
    }
  }
  const distance = (y: number) => Math.abs(2 * y - first - last);
  const sheets = layers.slice();
  for (const { a, b, width } of [...seams.values()].sort((l, r) =>
    distance(l.y) - distance(r.y) || r.width - l.width)) {
    if (width < 2 || groups[a] === groups[b]) continue;
    const left = sheets[a], right = sheets[b];
    const combined = new Map([...left, ...right]);
    if (weakPoint(combined)) continue;
    const old = groups[b];
    for (let id = 0; id < sheets.length; id++) {
      if (sheets[id] === left || sheets[id] === right) sheets[id] = combined;
      if (groups[id] === old) groups[id] = groups[a];
    }
  }
  return [...new Set(sheets)];
}

// A pin is critical when removing it splits the assembly. Merely counting
// anchors on each sheet misses a single link between two rigid subassemblies.
function criticalLinks(count: number, pins: Slot[]) {
  const links = [];
  for (const [i, skip] of pins.entries()) {
    const groups = pinGroups(count, pins, skip);
    if (groups.some(g => g !== groups[0])) links.push({ pin: i + 1, groups });
  }
  return links;
}

// Two sets of redundant pins may still depend on one common plate. Keep
// each physical pin intact and remove only its contact with the failed sheet.
function criticalSupports(count: number, pins: Slot[]) {
  const result: number[] = [];
  for (let i = 0; i < count; i++) {
    const remaining = pins.map(pin => ({ ids: pin.ids.filter(id => id !== i) }));
    const groups = pinGroups(count, remaining);
    if (new Set(groups).size > 2) result.push(i); // The removed plate is a group by itself.
  }
  return result;
}

// Leave the viewer-facing layer intact wherever shortening a back-inserted
// pin cannot introduce another single point of failure. A blind mortise still
// needs two complete layers and an unobstructed insertion from the far end.
function conceal(count: number, pins: Slot[], criticalPins: number[]) {
  for (const [i, pin] of pins.entries()) {
    if (pin.from !== 'back' || pin.ids.length < 3 || criticalPins.includes(i + 1)) continue;
    const cover = pin.ids.shift()!;
    if (criticalLinks(count, pins).length !== criticalPins.length) pin.ids.unshift(cover);
  }
}

function join(sheets: Sheet[], options: Slot[]) {
  const chosen = connections(sheets, options);
  const anchors = sheets.map(() => [] as Slot[]);
  function mark(slot: Slot) {
    for (const id of slot.ids) anchors[id].push(slot);
  }
  chosen.forEach(mark);
  let links = criticalLinks(sheets.length, chosen);
  // Prefer four pitches between centers. On compact sheets accept a diagonal
  // separation of two by two, still requiring the complete rim on both cuts.
  // When length and visibility tie, spread reinforcement across the shared
  // panels instead of clustering both pins at the start of a scanline.
  const seats = links.length ? options.map(slot => {
    let separation = Infinity;
    for (const id of slot.ids) for (const anchor of anchors[id]) {
      separation = Math.min(separation, distance2(slot, anchor));
    }
    return { slot, separation };
  }).sort((a, b) => b.slot.ids.length - a.slot.ids.length ||
    a.slot.exposure - b.slot.exposure || b.separation - a.separation) : [];
  for (const spacing of [16, 8]) for (const { slot } of seats) {
    if (!links.length || sheets.length + chosen.length >= LIMITS.maxOps) break;
    const { ids, rim } = slot;
    if (!links.some(({ groups }) => ids.some(id => groups[id] !== groups[ids[0]]))) continue;
    if (ids.some(id => anchors[id].some(b =>
      distance2(slot, b) < spacing || rim.includes(b.p) || rim.includes(b.p + b.step)))) continue;
    chosen.push(slot);
    mark(slot);
    links = criticalLinks(sheets.length, chosen);
  }
  const criticalPins = links.map(link => link.pin);
  conceal(sheets.length, chosen, criticalPins);
  const criticalSheets = criticalSupports(sheets.length, chosen);
  const pins = chosen.map(({ p, step, ids, from }) => {
    const cells: Bead[] = [];
    for (const id of ids) {
      const sheet = sheets[id];
      cells.push(sheet.get(p)!, sheet.get(p + step)!);
      sheet.delete(p);
      sheet.delete(p + step);
    }
    return { plane: step === 1 ? 'xy' as const : 'yz' as const, from, ids, cells };
  });
  return { pins, criticalPins, criticalSheets };
}

export function planPins(cut: Sheet[], zones: Design['pinFreeZones'] = []) {
  const options = slots(cut, zones);
  const layers = supportSections(cut, options);
  if (layers.length < 2) throw new ModelError('Add depth along Y (at least 2) or draw a single panel with canvas_draw_3d.');
  return { layers, ...join(layers, layers === cut ? options : slots(layers, zones)) };
}
