import { z } from 'zod';
import { CanvasError, LIMITS, ensure, identifier, modelLabel } from '../shared.mts';
import { spatialPoint } from '../protocol/spatial.ts';

const color = z.string().regex(/^(?:[A-Za-z0-9]{1,4}|#[0-9a-fA-F]{6}|erase)$/)
  .describe('Current palette code, #RRGGBB for nearest opaque bead, or erase to cut a hole.');
const size = z.int().min(1).max(128);
const origin = spatialPoint.describe('Lower left front corner [x,y,z]. X right, Y into the model, Z up.');
const solid = z.strictObject({
  kind: z.enum(['box', 'ellipsoid', 'cylinder']),
  origin, size: z.array(size).length(3).describe('Width, depth, height in beads. Cylinders stand along Z.'),
  color,
});
const pattern = z.strictObject({
  kind: z.literal('pattern'), origin,
  rows: z.array(z.string().regex(/^[A-Za-z0-9.]{1,128}$/)).min(1).max(128)
    .describe('Equal width, TOP row first. Dot leaves the previous form untouched.'),
  legend: z.record(z.string().regex(/^[A-Za-z0-9]$/), color),
  depth: size.optional().describe('Extend along +Y, default 1. Use thicker regions for relief.'),
});
export const modelSchema = z.strictObject({
  canvasId: identifier, expectedRevision: z.int().nonnegative(), requestId: identifier,
  name: modelLabel, placement: z.enum(['center', 'world']).optional(),
  forms: z.array(z.union([solid, pattern])).min(1).max(LIMITS.maxOps)
    .describe('In order, later beads replace earlier ones. For example [{"kind":"ellipsoid","origin":[0,0,0],"size":[13,7,11],"color":"#E86C31"}].'),
});
export type Design = z.infer<typeof modelSchema>;
export type Palette = { code: string; hex: string }[];
export type Point = [number, number, number];
export type Bead = { x: number; y: number; z: number; code: string };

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

export function voxelize(design: Design, palette: Palette) {
  const match = matcher(palette);
  const volume = new Map<string, Bead & { ink: string }>();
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
    for (let k = 0; k < h; k++) for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) {
      let value: string;
      if (form.kind === 'pattern') {
        const symbol = form.rows[h - 1 - k][i];
        if (symbol === '.') continue;
        if (!Object.hasOwn(form.legend, symbol))
          throw new ModelError('Add the missing pattern symbol to legend.', [x0 + i, y0 + j, z0 + k], 'INVALID_INPUT');
        value = form.legend[symbol];
      } else {
        if (form.kind !== 'box') {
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
        volume.set(key, { x, y, z, code: match(ink), ink });
      }
    }
  }
  if (!volume.size) throw new ModelError('No beads remain. Add a solid or reduce the cutouts.');
  const beads = [...volume.values()].sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x);
  // Overpainted and carved-away cells cannot cause lost contrast in the final design.
  const colors = new Map(beads.map(({ ink, code }) => [ink, code]));
  return { beads, colors: Object.fromEntries(colors) };
}
