import { z } from 'zod';
import { CANVAS_VERSION, identifier, LIMITS } from './tools';
import { CanvasError } from './drawing';
import { MIN_PORT, PUBLIC_KEY, RANDOM_KEY } from './secureChannel';

export const secret = z.string().regex(RANDOM_KEY);
export const paletteSystem = z.string().regex(/^[\p{L}\p{N}_-]{1,32}$/u);
const version = z.literal(CANVAS_VERSION);
export const discoveryOffer = z.strictObject({
  version, action: z.literal('connect'), kind: z.literal('3d').optional(),
  launch: z.uuidv4(), port: z.int().min(MIN_PORT).max(65535), publicKey: z.string().regex(PUBLIC_KEY),
  editorRef: z.string().regex(/^[0-9a-f]{12}$/).optional(),
});
export const challenge = z.strictObject({ version, server: secret });
export const legacyAutoChallenge = challenge.extend({ version: z.literal('canvas.v1') });
export const proof = z.strictObject({
  version, browser: secret, data: z.string().max(1024), publicKey: z.string().regex(PUBLIC_KEY),
});
export const intent = z.strictObject({ launch: identifier, pairing: z.literal(false) });
export const accepted = z.strictObject({
  launch: identifier, allowCreate: z.boolean(), kind: z.literal('3d').optional(),
  size: z.strictObject({ width: z.int().min(1).max(300), height: z.int().min(1).max(300) }).nullable(),
});
export const publicErrorCode = z.enum([
  'CANCELLED', 'COLOR_NOT_ALLOWED', 'CREATED_NOT_BOUND', 'CREATE_FAILED', 'CREATE_IN_PROGRESS',
  'DISCOVERY_UNAVAILABLE', 'EDITOR_BUSY', 'HISTORY_UNAVAILABLE', 'INTERNAL_ERROR', 'INVALID_INPUT', 'LAUNCH_FAILED',
  'LAYER_HIDDEN', 'LAYER_LOCKED', 'LIMIT_EXCEEDED', 'NOT_CONNECTED', 'NOT_TOP', 'OUT_OF_BOUNDS',
  'PAUSED', 'PREVIEW_EXPIRED', 'PROJECT_IN_USE', 'RATE_LIMITED', 'REQUEST_ID_CONFLICT',
  'RESULT_UNKNOWN', 'SCOPE_DENIED', 'SESSION_ACTIVE', 'SESSION_ENDED', 'SETUP_REQUIRED',
  'STALE_REVISION', 'TARGET_UNAVAILABLE', 'UNSUPPORTED_BOARD', 'VERSION_MISMATCH', 'COLLISION', 'OBJECT_LOCKED', 'INVALID_GEOMETRY',
]);

// Only API paths. Legend keys and arbitrary object names can contain private text.
const topFields = new Set([
  'canvasId', 'editorRef', 'kind', 'expectedRevision', 'requestId', 'view', 'scope', 'action', 'operationId', 'previewId',
  'cursor', 'limit', 'mode', 'width', 'height', 'ops', 'index', 'name', 'newLayer',
]);
const rectField = /^rect(\.(x|y|width|height))?$/;
function publicField(field: string) {
  if (field.length > 64) return false;
  if (topFields.has(field) || rectField.test(field)) return true;
  const op = /^ops\.(0|[1-9]\d?)(?:\.(.+))?$/.exec(field);
  if (!op || Number(op[1]) >= LIMITS.maxOps) return false;
  const path = op[2];
  if (!path || rectField.test(path) || /^(kind|legend|x|y|fill|code|(from|to)(\.(x|y))?)$/.test(path)) return true;
  if (/^(axis|action|plane|depth|hollow|turns|id|(origin|from|to|delta|pivot)(\.[012])?|ids(\.\d{1,3})?|points(\.\d{1,5}(\.[012])?)?)$/.test(path)) return true;
  const list = /^(rows|cells)(?:\.(0|[1-9]\d{0,4})(?:\.(x|y|code))?)?$/.exec(path);
  return !!list && (!list[2] || Number(list[2]) < LIMITS.maxCells) && (list[1] === 'cells' || !list[3]);
}

function sanitizeFailure(error: { code: string; field?: string }) {
  const code = publicErrorCode.safeParse(error.code);
  if (!code.success) return { code: 'INTERNAL_ERROR' as const };
  const field = error.field && publicField(error.field) ? error.field : undefined;
  return { code: code.data, ...(field ? { field } : {}) };
}

const fail = z.strictObject({
  code: z.string().regex(/^[A-Z_]{2,48}$/), field: z.string().regex(/^[a-zA-Z0-9.]{1,64}$/).optional(),
}).transform(sanitizeFailure);
const heartbeat = z.strictObject({ kind: z.literal('heartbeat') });
export const fromHelper = z.discriminatedUnion('kind', [
  heartbeat,
  z.strictObject({ kind: z.literal('request'), id: identifier, name: identifier, args: z.unknown() }),
  z.strictObject({ kind: z.literal('cancel'), id: identifier }),
]);
export const fromPage = z.discriminatedUnion('kind', [
  heartbeat,
  z.strictObject({ kind: z.literal('restoring') }),
  z.strictObject({ kind: z.literal('failed'), code: z.enum(['CREATE_FAILED', 'CREATED_NOT_BOUND', 'RESULT_UNKNOWN']) }),
  z.strictObject({
    kind: z.literal('ready3d'), canvasId: identifier, revision: z.int().nonnegative(),
    editorRef: z.string().regex(/^[0-9a-f]{12}$/).optional(), colorSystem: paletteSystem,
  }),
  z.strictObject({
    kind: z.literal('ready'), canvasId: identifier, revision: z.int().nonnegative(),
    editorRef: z.string().regex(/^[0-9a-f]{12}$/).optional(),
    width: z.int().positive(), height: z.int().positive(), colorSystem: paletteSystem,
  }),
  z.strictObject({ kind: z.literal('result'), id: identifier, result: z.record(z.string(), z.unknown()) }),
  z.strictObject({ kind: z.literal('error'), id: identifier, error: fail }),
]);
export type PageFrame = z.infer<typeof fromPage>;
export type HelperFrame = z.infer<typeof fromHelper>;
export type Acceptance = z.infer<typeof accepted>;

export function publicFailure(error: unknown) {
  return sanitizeFailure(error instanceof CanvasError ? error : { code: 'INTERNAL_ERROR' });
}

/** Serialize async WebCrypto calls on the same direction. A broken stream is never resumed. */
export function ordered(onFailure: () => void) {
  let last = Promise.resolve(), queued = 0, closed = false;
  return (step: () => Promise<void>) => {
    if (closed) return;
    if (++queued > 32) {
      closed = true;
      onFailure();
      return;
    }
    last = last.then(async () => {
      if (!closed) await step();
      queued--;
    }).catch(() => {
      closed = true;
      onFailure();
    });
  };
}
