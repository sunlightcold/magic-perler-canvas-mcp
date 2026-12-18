import { z } from 'zod';

export const DRAWING_LIMITS = { maxOps: 64, maxCells: 16_384, maxBytes: 262_144 } as const;

export class CanvasError extends Error {
  constructor(readonly code: string, readonly field?: string) {
    super(code);
  }
}

export function ensure(condition: unknown, error: string, field?: string): asserts condition {
  if (!condition) throw new CanvasError(error, field);
}

const publicFields = new Set([
  'canvasId', 'expectedRevision', 'requestId', 'view', 'scope', 'action', 'operationId', 'previewId',
  'cursor', 'limit', 'mode', 'ops', 'newLayer', 'index', 'name', 'kind', 'legend', 'rows', 'cells', 'x', 'y', 'rect', 'width',
  'height', 'from', 'to', 'fill', 'code',
]);

export function parseInput<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const path: (string | number)[] = [];
  for (const part of result.error.issues[0]?.path ?? []) {
    if (typeof part !== 'number' && (typeof part !== 'string' || !publicFields.has(part))) break;
    path.push(part);
    if (part === 'legend') break;
  }
  throw new CanvasError('INVALID_INPUT', path.join('.') || undefined);
}

const coordinate = z.int().nonnegative();
const code = z.string().min(1).max(64);
const grid = z.strictObject({
  kind: z.literal('grid'), x: coordinate, y: coordinate,
  legend: z.record(z.string().regex(/^[A-Za-z0-9]$/), code),
  rows: z.array(z.string().min(1)).min(1),
});
const point = z.strictObject({ x: coordinate, y: coordinate });
const ink = code.nullable();
const cell = point.extend({ code: ink });
export const rectSchema = point.extend({ width: z.int().positive(), height: z.int().positive() });
export type CanvasRect = z.infer<typeof rectSchema>;
export const operationsSchema = z.array(z.discriminatedUnion('kind', [
  grid,
  z.strictObject({ kind: z.literal('cells'), cells: z.array(cell).min(1).max(DRAWING_LIMITS.maxCells) }),
  z.strictObject({ kind: z.literal('line'), from: point, to: point, code: ink }),
  z.strictObject({ kind: z.literal('rect'), rect: rectSchema, fill: z.boolean(), code: ink }),
  point.extend({ kind: z.literal('flood'), rect: rectSchema, code: ink }),
  z.strictObject({ kind: z.literal('replace'), rect: rectSchema, from: code, to: ink }),
])).min(1).max(DRAWING_LIMITS.maxOps);
