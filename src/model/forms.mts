import { z } from 'zod';
import { CanvasError, LIMITS, ensure, identifier, modelLabel } from '../shared.mts';
import { spatialPoint } from '../protocol/spatial.ts';

const color = z.string().regex(/^(?:[A-Za-z0-9]{1,4}|#[0-9a-fA-F]{6}|erase)$/)
  .describe('Current palette code, #RRGGBB for nearest opaque bead, or erase to cut a hole.');
const size = z.int().min(1).max(128);
const part = modelLabel.max(56).optional().describe('Section name, e.g. left wing. Touching names split on each XZ layer. Omit for paint to keep the section underneath.');
const origin = spatialPoint.describe('Lower left front corner [x,y,z]. X right, Y into the model, Z up.');
const solid = z.strictObject({
  kind: z.enum(['ellipsoid', 'cylinder']),
  origin, size: z.array(size).length(3).describe('Width, depth, height in beads. Cylinders stand along Z.'),
  color, part,
});
const box = solid.extend({
  kind: z.literal('box'),
  round: z.boolean().optional().describe('Round the outline and depth edges to fit this box. Paint detail afterwards.'),
});
const pattern = z.strictObject({
  kind: z.literal('pattern'), origin, part,
  round: z.boolean().optional().describe('Trim single-bead tips on a solid shoulder in this pattern. Leave off for fine paint.'),
  rows: z.array(z.string().regex(/^[A-Za-z0-9.]{1,128}$/)).min(1).max(128)
    .describe('Equal width, TOP row first. Dot leaves the previous form untouched.'),
  legend: z.record(z.string().regex(/^[A-Za-z0-9]$/), color),
  depth: size.optional().describe('Extend along +Y, default 1. Use thicker regions for relief.'),
});
const coordinate = z.int().min(-127).max(127);
const pinFreeZone = z.strictObject({ x: coordinate, z: coordinate, width: size, height: size });
export const modelSchema = z.strictObject({
  canvasId: identifier, expectedRevision: z.int().nonnegative(), requestId: identifier,
  name: modelLabel, placement: z.enum(['center', 'world']).optional(),
  pinFreeZones: z.array(pinFreeZone).max(16).optional().describe(
    'Keep both cells of every pin out of these local XZ rectangles at all depths. Use lower-left x,z and bead counts. Protect eyes and fine motifs.'),
  hollow: z.boolean().optional().describe('Save beads inside the model while keeping the surfaces, supports and pin rims.'),
  forms: z.array(z.union([box, solid, pattern])).min(1).max(LIMITS.maxOps)
    .describe('In order, later beads replace earlier ones. For example [{"kind":"ellipsoid","origin":[0,0,0],"size":[13,7,11],"color":"#E86C31"}].'),
});
export type Design = z.infer<typeof modelSchema>;
export type Palette = { code: string; hex: string }[];
export type Point = [number, number, number];
export type Bead = { x: number; y: number; z: number; code: string; ink: string; part?: string };

export class ModelError extends CanvasError {
  constructor(readonly hint: string, readonly at?: Point, code = 'INVALID_GEOMETRY') {
    super(code);
  }
}

// Oklab keeps lightness and hue meaningful when comparing two sRGB samples.
function lab(hex: string): Point {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b);
  const m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b);
  const s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
  return [.2104542553 * l + .793617785 * m - .0040720468 * s,
  1.9779984951 * l - 2.428592205 * m + .4505937099 * s, .0259040371 * l + .7827717662 * m - .808675766 * s];
}

function matcher(palette: Palette) {
  const all = palette.filter(item => /^[A-Za-z0-9]{1,4}$/.test(item.code))
    .sort((a, b) => a.code < b.code ? -1 : a.code > b.code ? 1 : 0);
  const opaque = all.filter(item => item.hex.length === 7 || item.hex.slice(7).toLowerCase() === 'ff')
    .map(item => ({ ...item, lab: lab(item.hex) }));
  const matches = new Map<string, string>();
  function match(key: string) {
    if (matches.has(key)) return matches.get(key)!;
    ensure(matches.size < 62, 'LIMIT_EXCEEDED');
    let code: string | undefined;
    if (key.startsWith('#')) {
      const [l, a, b] = lab(key);
      let best = Infinity;
      for (const sample of opaque) {
        const [ll, aa, bb] = sample.lab;
        const d = (l - ll) ** 2 + (a - aa) ** 2 + (b - bb) ** 2;
        if (d < best) { best = d; code = sample.code; }
      }
    } else code = all.find(item => item.code === key)?.code;
    ensure(code, 'COLOR_NOT_ALLOWED');
    matches.set(key, code);
    return code;
  }
  return match;
}

// Squared distance to the inset box, sampled at bead centers. Thin reliefs
// keep their depth and round only in the plane facing the viewer.
function cornerDistance(i: number, width: number, radius: number) {
  return Math.max(0, radius - 0.5 - Math.min(i, width - 1 - i)) ** 2;
}

const neighbors = [[1, 0], [-1, 0], [0, 1], [0, -1]];
function isTip({ rows, legend }: z.infer<typeof pattern>, x: number, y: number) {
  function filled(i: number, j: number) {
    const key = rows[j]?.[i];
    return key && key !== '.' && legend[key] !== 'erase';
  }
  const touching = neighbors.filter(([dx, dy]) => filled(x + dx, y + dy));
  if (touching.length !== 1) return false;
  // Only trim a leaf attached to a 2×2 patch. A line or bridge is deliberate
  // geometry and must still pass the usual structural checks.
  const [dx, dy] = touching[0];
  const u = x + dx, v = y + dy;
  return filled(u + dx, v + dy) && [-1, 1].some(s =>
    filled(u + s * dy, v + s * dx) && filled(u + dx + s * dy, v + dy + s * dx));
}

export function voxelize(design: Design, palette: Palette) {
  const match = matcher(palette);
  const volume = new Map<string, Bead>();
  let budget = LIMITS.maxCells as number;
  for (const form of design.forms) {
    const [x0, y0, z0] = form.origin;
    const [w, d, h] = form.kind === 'pattern'
      ? [form.rows[0].length, form.depth ?? 1, form.rows.length] : form.size;
    if (form.kind === 'pattern' && form.rows.some(row => row.length !== w))
      throw new ModelError('Give every pattern row the same width.', form.origin, 'INVALID_INPUT');
    budget -= w * d * h;
    ensure(budget >= 0, 'LIMIT_EXCEEDED');
    ensure(x0 + w <= 128 && y0 + d <= 128 && z0 + h <= 128, 'OUT_OF_BOUNDS');
    const radius = form.kind === 'box' && form.round ? Math.floor(Math.min(w, h) / 3) : 0;
    const depthRadius = Math.min(radius, Math.floor(d / 2));
    for (let k = 0; k < h; k++) for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) {
      let value: string;
      if (form.kind === 'pattern') {
        const symbol = form.rows[h - 1 - k][i];
        if (symbol === '.') continue;
        if (!Object.hasOwn(form.legend, symbol))
          throw new ModelError('Add the missing pattern symbol to legend.', [x0 + i, y0 + j, z0 + k], 'INVALID_INPUT');
        value = form.legend[symbol];
        if (form.round && value !== 'erase' && isTip(form, i, h - 1 - k)) continue;
      } else {
        if (form.kind === 'box') {
          if (radius && cornerDistance(i, w, radius) + cornerDistance(k, h, radius) +
            cornerDistance(j, d, depthRadius) > radius ** 2) continue;
        } else {
          const r = ((2 * i + 1 - w) / w) ** 2 + ((2 * j + 1 - d) / d) ** 2;
          if (r + (form.kind === 'ellipsoid' ? ((2 * k + 1 - h) / h) ** 2 : 0) > 1 + 1e-12) continue;
        }
        value = form.color;
      }
      const x = x0 + i, y = y0 + j, z = z0 + k;
      const key = [x, y, z].join(',');
      if (value === 'erase') volume.delete(key);
      else {
        const ink = value.startsWith('#') ? value.toUpperCase() : value;
        volume.set(key, { x, y, z, code: match(ink), ink, part: form.part ?? volume.get(key)?.part });
      }
    }
  }
  if (!volume.size) throw new ModelError('No beads remain. Add a solid or reduce the cutouts.');
  const beads = [...volume.values()].sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x);
  return { beads };
}
