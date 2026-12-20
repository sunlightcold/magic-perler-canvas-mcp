import { z } from 'zod';
import { DRAWING_LIMITS } from './drawing';

const coordinate = z.int().min(-127).max(127);
// Homogeneous array schemas work in clients that only accept one object in JSON Schema "items".
export const spatialPoint = z.array(coordinate).length(3)
  .transform(([x, y, z]): [number, number, number] => [x, y, z]);
export const spatialAxis = z.enum(['x', 'y', 'z']);
export const spatialCode = z.string().regex(/^[A-Za-z0-9]{1,4}$/);
export const spatialView = z.enum(['iso', 'front', 'top', 'right', 'back']);
export const spatialRef = z.string().regex(/^n[0-9a-f]{12}$/);

const paint = z.strictObject({
  action: z.enum(['add', 'paint', 'erase']).optional(),
  code: spatialCode.optional(), axis: spatialAxis.optional(),
});
const range = paint.extend({ from: spatialPoint, to: spatialPoint });
const objects = z.strictObject({ ids: z.array(spatialRef).min(1).max(128) });
const pattern = z.strictObject({
  origin: spatialPoint, plane: z.enum(['xy', 'xz', 'yz']),
  legend: z.record(z.string().regex(/^[a-zA-Z0-9]$/), spatialCode),
});
export const spatialOps = z.array(z.discriminatedUnion('kind', [
  paint.extend({ kind: z.literal('cells'), points: z.array(spatialPoint).min(1).max(DRAWING_LIMITS.maxCells) }),
  range.extend({ kind: z.literal('box'), hollow: z.boolean().optional() }),
  range.extend({ kind: z.literal('line') }),
  pattern.extend({
    kind: z.literal('panel'),
    rows: z.array(z.string().regex(/^[a-zA-Z0-9.]{1,255}$/)).min(1).max(255),
  }),
  pattern.extend({
    kind: z.literal('grid'),
    axis: spatialAxis.optional(), depth: z.int().min(1).max(255).optional(),
    rows: z.array(z.string().regex(/^[a-zA-Z0-9._]{1,255}$/)).min(1).max(255),
  }),
  objects.extend({ kind: z.literal('move'), delta: spatialPoint }),
  objects.extend({ kind: z.literal('rotate'), axis: spatialAxis, pivot: spatialPoint, turns: z.int().min(-3).max(3) }),
  objects.extend({ kind: z.literal('split') }),
  objects.extend({ kind: z.literal('hollow') }),
  objects.extend({ kind: z.literal('group') }),
  z.strictObject({ kind: z.literal('ungroup'), id: spatialRef }),
])).min(1).max(DRAWING_LIMITS.maxOps);
export type SpatialOp = z.infer<typeof spatialOps>[number];
