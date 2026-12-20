import { z } from 'zod';
import { spatialAxis, spatialPoint, spatialCode, spatialRef, spatialView } from './protocol/spatial.ts';
import { LIMITS, ensure, identifier, layerAction, modelLabel, paletteSystem, publicErrorCode, rectSchema, type CanvasResult, type ToolCall } from './shared.mts';

const count = z.int().nonnegative();
const cell = z.string().regex(/^[\p{L}\p{N}_#-]{1,64}$/u);
const current = z.strictObject({ canvasId: identifier, revision: count });
const layers = z.array(z.strictObject({
  index: count, active: z.boolean(), visible: z.boolean(), locked: z.boolean(),
}));
const inspection = current.extend({
  entry: z.enum(['attached', 'created']), state: z.enum(['active', 'busy']),
  width: count, height: count, board: z.literal('rectangle'), colorSystem: paletteSystem,
  targetMode: z.enum(['newLayer', 'currentLayer']), targetState: z.enum(['pending', 'ready', 'blocked']),
  layers: layers.optional(),
  supportedOps: z.array(z.enum(['grid', 'cells', 'line', 'rect', 'flood', 'replace'])).max(6),
  limits: z.strictObject({ maxBytes: count, maxCells: count, maxOps: count }),
  undoOperationId: identifier.nullable(), redoOperationId: identifier.nullable(),
});
const write = current.extend({ requestId: identifier, total: count });
const drawing = write.extend({
  changedCells: count, visibleChangedCells: count, beadDelta: z.int(), bounds: rectSchema.nullable(),
});
const applied = drawing.extend({ status: z.literal('applied'), operationId: identifier });
const previewed = drawing.extend({ status: z.literal('previewed'), previewId: identifier, expiresInMs: count });
const unchanged = drawing.extend({ status: z.literal('no_change') });
const history = write.extend({
  status: z.literal('applied'), action: z.enum(['undo', 'redo']), operationId: identifier,
});
const layerChange = write.extend({
  status: z.enum(['applied', 'no_change']), action: layerAction, layers, operationId: identifier.optional(),
});
const scene = current.extend({
  kind: z.literal('3d'), entry: z.enum(['attached', 'created']), state: z.enum(['active', 'busy']),
  colorSystem: paletteSystem, total: count, objects: count, parts: count, bounds: z.strictObject({
    min: spatialPoint, max: spatialPoint,
  }).nullable(),
  undoOperationId: identifier.nullable(), redoOperationId: identifier.nullable(),
  limits: z.strictObject({ maxBytes: count, maxCells: count, maxOps: count, maxSceneCells: count }),
});
const model = z.strictObject({
  name: modelLabel, partNames: z.array(modelLabel).min(1).max(128),
  ids: z.array(spatialRef).min(1).max(128), groupId: spatialRef.nullable(),
  offset: z.array(z.int().min(-254).max(254)).length(3),
}).refine(({ ids, groupId, partNames }) => ids.length === partNames.length && new Set(ids).size === ids.length &&
  (ids.length === 1 ? groupId === null : groupId !== null && !ids.includes(groupId)));
const spatialWrite = write.extend({
  kind: z.literal('3d'), changedCells: count, beadDelta: z.int(), parts: count, model: model.optional(),
});
const sceneApplied = spatialWrite.extend({ status: z.literal('applied'), operationId: identifier });
const sceneDraw = z.union([sceneApplied, spatialWrite.extend({ status: z.literal('no_change') }),
  spatialWrite.extend({ status: z.literal('previewed'), previewId: identifier, expiresInMs: count })]);
const page = current.extend({ total: count, nextCursor: count.nullable() });
const node = z.strictObject({
  id: spatialRef, parent: spatialRef.nullable(), type: z.enum(['group', 'body', 'part']),
  locked: z.boolean(), axis: spatialAxis.nullable(), count,
});
const positive = z.int().positive();
const board = z.strictObject({
  number: positive, side: positive.min(104).max(255), beads: positive,
  parts: z.array(z.strictObject({
    id: spatialRef, parent: spatialRef.nullable(), label: z.string().regex(/^P\d{2,4}(-\d{2,4})?$/),
    x: count, y: count, labelX: count,
    width: positive, height: positive, beads: positive,
  })).min(1).max(1024),
  counts: z.array(z.strictObject({ code: spatialCode, count: positive })).min(1).max(4096),
}).refine(({ parts, counts, side, beads }) =>
  (side === 104 || (parts.length === 1 && Math.max(parts[0].width, parts[0].height) === side)) &&
  beads <= side * side &&
  parts.every(p => p.x + p.width <= side && p.y + p.height <= side && p.beads <= p.width * p.height &&
    p.labelX >= p.x && p.labelX < p.x + p.width && p.parent !== p.id) &&
  new Set(parts.map(p => p.id)).size === parts.length &&
  new Set(parts.map(p => p.label)).size === parts.length &&
  new Set(counts.map(c => c.code)).size === counts.length &&
  parts.reduce((n, p) => n + p.beads, 0) === beads && counts.reduce((n, c) => n + c.count, 0) === beads);
const joint = z.strictObject({
  a: spatialRef, b: spatialRef, kind: z.enum(['parallel', 'cross', 'edge', 'contact']),
  faces: positive, slots: count, through: count,
}).refine(j => j.a !== j.b && j.through <= j.slots && j.slots <= j.faces && (j.kind === 'cross' || j.slots === 0));
const sceneRead = z.discriminatedUnion('view', [
  page.extend({ view: z.literal('boards'), items: z.array(board).max(1) }),
  page.extend({ view: z.literal('joints'), items: z.array(joint).max(1024) }),
  page.extend({ view: z.literal('objects'), items: z.array(node).max(1024) }),
  page.extend({ view: z.literal('cells'), items: z.array(z.strictObject({
    point: spatialPoint, code: spatialCode, id: spatialRef,
  })).max(1024) }),
  page.extend({ view: z.literal('check'), items: z.array(z.strictObject({
    id: spatialRef, split: z.boolean(), pieces: count, isolated: z.boolean(), weak: count, singles: count,
  })).max(1024) }),
]);
const receipt = z.union([sceneDraw, layerChange, applied, previewed, unchanged, history, z.strictObject({ code: publicErrorCode })]);
const pageResults = {
  canvas_inspect: z.union([inspection, scene, z.strictObject({ state: z.literal('paused') })]),
  canvas_palette: current.extend({
    colors: z.array(z.strictObject({ code: cell, hex: z.string().regex(/^#[a-f0-9]{6}([a-f0-9]{2})?$/i) })).max(LIMITS.palette),
    nextCursor: identifier.nullable(),
  }),
  canvas_read: current.extend({
    rect: rectSchema, rows: z.array(z.array(cell.nullable())), total: count,
    counts: z.array(z.strictObject({ code: cell, count })).max(LIMITS.read),
  }),
  canvas_render: current.extend({
    rect: rectSchema, width: count.max(LIMITS.side), height: count.max(LIMITS.side), total: count,
    png: z.string().max(Math.ceil(LIMITS.png / 3) * 4).startsWith('iVBORw0KGgo').base64(),
  }),
  canvas_layer: layerChange,
  canvas_draw: z.union([applied, previewed, unchanged]),
  canvas_read_3d: sceneRead,
  canvas_draw_3d: sceneDraw,
  canvas_render_3d: current.extend({
    view: spatialView, width: count.max(LIMITS.side), height: count.max(LIMITS.side), total: count,
    png: z.string().max(Math.ceil(LIMITS.png / 3) * 4).startsWith('iVBORw0KGgo').base64(),
  }),
  canvas_commit: z.union([applied, sceneApplied]),
  canvas_history: history,
  canvas_result: z.strictObject({
    status: z.enum(['applied', 'no_change', 'previewed', 'processing', 'rejected', 'cancelled', 'unknown']),
    receipt: receipt.optional(),
  }),
};

/** Never forward arbitrary browser objects, even from an authenticated peer. */
export function checkedReply(request: ToolCall, value: unknown, canvasId: string, kind: '2d' | '3d' = '2d'): CanvasResult {
  ensure(request.name !== 'canvas_create' && request.name !== 'canvas_connect', 'SCOPE_DENIED');
  const parsed = pageResults[request.name].safeParse(value);
  ensure(parsed.success, 'SCOPE_DENIED');
  const data = parsed.data;
  const snapshot = 'receipt' in data ? data.receipt : data;
  if (snapshot && 'canvasId' in snapshot) ensure(snapshot.canvasId === canvasId, 'SCOPE_DENIED');
  if (snapshot && 'requestId' in snapshot) {
    ensure('requestId' in request.args && snapshot.requestId === request.args.requestId, 'SCOPE_DENIED');
  }
  if (snapshot && ('kind' in snapshot || 'board' in snapshot || 'changedCells' in snapshot)) {
    ensure(('kind' in snapshot) === (kind === '3d'), 'SCOPE_DENIED');
  }
  if (request.name === 'canvas_draw_3d') {
    const { ops, model } = request.args;
    const received = snapshot && 'model' in snapshot ? snapshot.model : undefined;
    ensure(model?.name === received?.name, 'SCOPE_DENIED');
    if (!model || !received) return data;
    const selection = ops[0].kind === 'group' ? ops[0].ids : undefined;
    ensure((model.placement !== 'world' || received.offset.every(n => n === 0)) &&
      received.ids.length === (selection?.length ?? ops.length) &&
      received.ids.every((id, i) => (!selection || selection[i] === id) &&
        (!model.partNames?.[i] || model.partNames[i] === received.partNames[i])), 'SCOPE_DENIED');
  }
  if ('view' in data) {
    ensure((request.name === 'canvas_read_3d' || request.name === 'canvas_render_3d') &&
      data.view === request.args.view, 'SCOPE_DENIED');
    if ('items' in data) {
      ensure(request.name === 'canvas_read_3d' && data.revision === request.args.expectedRevision, 'SCOPE_DENIED');
      const { cursor = 0, limit = 256 } = request.args;
      const end = Math.min(data.total, cursor + (data.view === 'boards' ? 1 : limit));
      ensure(data.items.length === end - cursor && data.nextCursor === (end < data.total ? end : null), 'SCOPE_DENIED');
      if (data.view === 'boards' && data.items.length) ensure(data.items[0].number === end, 'SCOPE_DENIED');
    }
  }
  if ('rows' in data) {
    ensure(request.name === 'canvas_read', 'SCOPE_DENIED');
    const { width, height } = request.args.rect;
    ensure(width * height <= LIMITS.read && data.rows.length === height &&
      data.rows.every(row => row.length === width), 'SCOPE_DENIED');
  }
  if ('rect' in data && 'rect' in request.args && request.args.rect) {
    const rect = request.args.rect;
    ensure(rect.x === data.rect.x && rect.y === data.rect.y && rect.width === data.rect.width &&
      rect.height === data.rect.height, 'SCOPE_DENIED');
  }
  return data;
}
