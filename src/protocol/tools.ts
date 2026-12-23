import { z } from 'zod';
import { spatialOps, spatialView } from './spatial';
import { DRAWING_LIMITS, ensure, operationsSchema, parseInput, rectSchema } from './drawing';

export const CANVAS_MAJOR = 'v2';
export const CANVAS_VERSION = `canvas.${CANVAS_MAJOR}` as const;
export const LIMITS = {
  ...DRAWING_LIMITS,
  read: 4096, palette: 128, png: 1_048_576, side: 1024,
  previewMs: 120_000, receipts: 1024,
  openMs: 90_000, restoreMs: 60_000, heartbeatMs: 10_000, idleMs: 1_800_000,
} as const;

export const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const size = z.int().min(1).max(300);
const current = z.strictObject({ canvasId: identifier, expectedRevision: z.int().nonnegative() });
const mutation = current.extend({ requestId: identifier });
const view = z.enum(['target', 'composite']);

export const layerAction = z.enum([
  'create', 'select', 'duplicate', 'rename', 'moveUp', 'moveDown', 'mergeDown',
  'show', 'hide', 'lock', 'unlock', 'clear', 'remove',
]);

const editorKind = z.enum(['2d', '3d']).optional();
export const modelLabel = z.string().trim().min(1).max(64).regex(/^[^\p{Cc}\p{Cf}]+$/u);
const partLabels = z.array(modelLabel.nullable()).min(1).max(128).optional();
const model = z.strictObject({
  name: modelLabel,
  placement: z.enum(['center', 'world']).optional(),
  partNames: partLabels,
  partGroups: partLabels.describe('One entry per panel or selected part. Repeated names create subassemblies. Null keeps the part under the main model.'),
});
export type SpatialModel = z.infer<typeof model>;

export const schemas = {
  canvas_connect: z.strictObject({
    kind: editorKind,
    editorRef: z.string().regex(/^[0-9a-f]{12}$/).optional(),
    browserAccess: z.enum(['prompt', 'denied']).optional().describe('Only pass the browserAccess value in a copied editor prompt. Omit if absent.'),
  }).refine(input => !input.browserAccess || !!input.editorRef),
  canvas_create: z.strictObject({ requestId: identifier, kind: editorKind, width: size.optional(), height: size.optional() })
    .refine(input => (input.width === undefined) === (input.height === undefined) && (input.kind !== '3d' || input.width === undefined)),
  canvas_inspect: z.strictObject({}),
  canvas_palette: current.extend({
    cursor: identifier.optional(), limit: z.int().positive().max(LIMITS.palette).optional(),
  }),
  canvas_read: current.extend({ view, rect: rectSchema }),
  canvas_render: current.extend({ view, rect: rectSchema.optional(), previewId: identifier.optional() }),
  canvas_layer: mutation.extend({
    action: layerAction, index: z.int().nonnegative().optional(),
    name: z.string().trim().min(1).max(64).regex(/^[^\p{Cc}]+$/u).optional(),
  }).refine(({ action, name, index }) => {
    if (action === 'create') return index === undefined;
    if (action === 'rename') return !!name;
    return !name && (action !== 'select' || index !== undefined);
  }),
  canvas_draw: mutation.extend({
    mode: z.enum(['preview', 'apply']), ops: operationsSchema, newLayer: z.boolean().optional(),
  }),
  canvas_read_3d: current.extend({
    view: z.enum(['objects', 'cells', 'check', 'boards', 'joints']), cursor: z.int().nonnegative().optional(),
    limit: z.int().min(1).max(1024).optional(), previewId: identifier.optional(),
  }),
  canvas_render_3d: current.extend({ view: spatialView, previewId: identifier.optional() }),
  canvas_draw_3d: mutation.extend({
    mode: z.enum(['preview', 'apply']), ops: spatialOps, model: model.optional(),
  }).refine(({ ops, model }) => {
    if (!model) return true;
    const count = ops.length === 1 && ops[0].kind === 'group' && ops[0].ids.length >= 2 ? ops[0].ids.length
      : ops.every(op => op.kind === 'panel') ? ops.length : 0;
    const names = model.partNames?.filter(name => name !== null) ?? [];
    return count > 0 && (!model.partNames || model.partNames.length === count) &&
      (!model.partGroups || model.partGroups.length === count) && new Set(names).size === names.length;
  }),
  canvas_commit: mutation.extend({ previewId: identifier }),
  canvas_history: mutation.extend({ action: z.enum(['undo', 'redo']), operationId: identifier.optional() }),
  canvas_result: z.strictObject({
    requestId: identifier, scope: z.literal('create').optional(), canvasId: identifier.optional(),
  }).refine(input => Boolean(input.scope) !== Boolean(input.canvasId)),
};

export type ToolName = keyof typeof schemas;
export type ToolArgs<N extends ToolName> = z.infer<(typeof schemas)[N]>;
export type ToolCall = { [N in ToolName]: { name: N; args: ToolArgs<N> } }[ToolName];
export type Mutation = Extract<ToolCall, { name: 'canvas_layer' | 'canvas_draw' | 'canvas_commit' | 'canvas_history' }>;
export type SpatialMutation = Extract<ToolCall, { name: 'canvas_draw_3d' | 'canvas_commit' | 'canvas_history' }>;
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
