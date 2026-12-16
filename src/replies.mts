import { z } from 'zod';
import { LIMITS, ensure, identifier, paletteSystem, publicErrorCode, rectSchema, type CanvasResult, type ToolCall } from './shared.mts';

const count = z.int().nonnegative();
const cell = z.string().regex(/^[\p{L}\p{N}_#-]{1,64}$/u);
const current = z.strictObject({ canvasId: identifier, revision: count });
const inspection = current.extend({
  entry: z.enum(['attached', 'created']), state: z.enum(['active', 'busy']),
  width: count, height: count, board: z.literal('rectangle'), colorSystem: paletteSystem,
  targetMode: z.enum(['newLayer', 'currentLayer']), targetState: z.enum(['pending', 'ready', 'blocked']),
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
const receipt = z.union([applied, previewed, unchanged, history, z.strictObject({ code: publicErrorCode })]);
const pageResults = {
  canvas_inspect: z.union([inspection, z.strictObject({ state: z.literal('paused') })]),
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
  canvas_draw: z.union([applied, previewed, unchanged]),
  canvas_commit: applied,
  canvas_history: history,
  canvas_result: z.strictObject({
    status: z.enum(['applied', 'no_change', 'previewed', 'processing', 'rejected', 'cancelled', 'unknown']),
    receipt: receipt.optional(),
  }),
};

/** Never forward arbitrary browser objects, even from an authenticated peer. */
export function checkedReply(request: ToolCall, value: unknown, canvasId: string): CanvasResult {
  ensure(request.name !== 'canvas_create', 'SCOPE_DENIED');
  const parsed = pageResults[request.name].safeParse(value);
  ensure(parsed.success, 'SCOPE_DENIED');
  const data = parsed.data;
  const snapshot = 'receipt' in data ? data.receipt : data;
  if (snapshot && 'canvasId' in snapshot) ensure(snapshot.canvasId === canvasId, 'SCOPE_DENIED');
  if (snapshot && 'requestId' in snapshot) {
    ensure('requestId' in request.args && snapshot.requestId === request.args.requestId, 'SCOPE_DENIED');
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
