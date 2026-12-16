import { z } from 'zod';
import { DRAWING_LIMITS, ensure, operationsSchema, parseInput, rectSchema } from './drawing';

export const CANVAS_VERSION = 'canvas.v1';
export const LIMITS = {
  ...DRAWING_LIMITS,
  read: 4096, palette: 128, png: 1_048_576, side: 1024,
  previewMs: 120_000, receipts: 1024, writesPerSecond: 5, rendersPerSecond: 2,
  openMs: 90_000, restoreMs: 60_000, heartbeatMs: 10_000, idleMs: 1_800_000,
} as const;

export const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const size = z.int().min(1).max(300);
const current = z.strictObject({ canvasId: identifier, expectedRevision: z.int().nonnegative() });
const mutation = current.extend({ requestId: identifier });
const view = z.enum(['target', 'composite']);

export const schemas = {
  canvas_create: z.strictObject({ requestId: identifier, width: size.optional(), height: size.optional() })
    .refine(input => (input.width === undefined) === (input.height === undefined)),
  canvas_inspect: z.strictObject({}),
  canvas_palette: current.extend({
    cursor: identifier.optional(), limit: z.int().positive().max(LIMITS.palette).optional(),
  }),
  canvas_read: current.extend({ view, rect: rectSchema }),
  canvas_render: current.extend({ view, rect: rectSchema.optional(), previewId: identifier.optional() }),
  canvas_draw: mutation.extend({ mode: z.enum(['preview', 'apply']), ops: operationsSchema }),
  canvas_commit: mutation.extend({ previewId: identifier }),
  canvas_history: mutation.extend({ action: z.enum(['undo', 'redo']), operationId: identifier }),
  canvas_result: z.strictObject({
    requestId: identifier, scope: z.literal('create').optional(), canvasId: identifier.optional(),
  }).refine(input => Boolean(input.scope) !== Boolean(input.canvasId)),
};

export type ToolName = keyof typeof schemas;
export type ToolArgs<N extends ToolName> = z.infer<(typeof schemas)[N]>;
export type ToolCall = { [N in ToolName]: { name: N; args: ToolArgs<N> } }[ToolName];
export type Mutation = Extract<ToolCall, { name: 'canvas_draw' | 'canvas_commit' | 'canvas_history' }>;
export type CanvasResult = Record<string, unknown> & { png?: string };

function checkJson(value: unknown, depth = 0) {
  ensure(depth <= 10, 'INVALID_INPUT');
  if (!value || typeof value !== 'object') {
    ensure(value !== undefined && typeof value !== 'function' && typeof value !== 'symbol', 'INVALID_INPUT');
    return;
  }
  const proto = Object.getPrototypeOf(value);
  ensure(proto === null || proto === Object.prototype || Array.isArray(value), 'INVALID_INPUT');
  for (const [key, child] of Object.entries(value)) {
    ensure(!['__proto__', 'constructor', 'prototype'].includes(key), 'INVALID_INPUT');
    checkJson(child, depth + 1);
  }
}

/** Both sides validate independently. The caller cannot supply a method, store path or source. */
export function parseTool(name: string, args: unknown): ToolCall {
  ensure(Object.hasOwn(schemas, name), 'SCOPE_DENIED');
  checkJson(args);
  ensure(new TextEncoder().encode(JSON.stringify(args)).length <= LIMITS.maxBytes, 'LIMIT_EXCEEDED');
  const parsed = parseInput(schemas[name as ToolName], args);
  return { name, args: parsed } as ToolCall;
}
