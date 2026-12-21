import { CanvasError, ensure, LIMITS, parseInput, parseTool, type CanvasResult } from '../shared.mts';
import type { Bridge } from '../stdio.mts';
import { compileModel } from './assembly.mts';
import { ModelError, modelSchema, type Design, type Palette } from './forms.mts';

export function parseDesign(args: unknown): Design {
  ensure(Buffer.byteLength(JSON.stringify(args)) <= LIMITS.maxBytes, 'LIMIT_EXCEEDED');
  return parseInput(modelSchema, args);
}

// The desktop recipe is never sent over the wire. Each step still passes through
// the normal canvas.v2 input, scope and response checks on this same connection.
export async function previewModel(bridge: Bridge, design: Design, signal: AbortSignal): Promise<CanvasResult> {
  const { canvasId, expectedRevision, requestId } = design;
  const stamp = { canvasId, expectedRevision };
  const call = (name: string, args: unknown) => bridge.call(parseTool(name, args), signal);
  const state = await call('canvas_inspect', {});
  ensure(state.state !== 'paused', 'PAUSED');
  ensure(state.kind === '3d' && state.canvasId === canvasId, 'SCOPE_DENIED');
  ensure(state.revision === expectedRevision, 'STALE_REVISION');
  ensure(state.state === 'active', 'EDITOR_BUSY');
  const palette: Palette = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await call('canvas_palette', { ...stamp, limit: LIMITS.palette, ...(cursor && { cursor }) });
    ensure(page.revision === expectedRevision, 'STALE_REVISION');
    palette.push(...page.colors as Palette);
    if (page.nextCursor === null) break;
    cursor = page.nextCursor as string;
    ensure(!seen.has(cursor) && seen.size < 31, 'LIMIT_EXCEEDED');
    seen.add(cursor);
  } while (true);

  const { ops, model, plan, viewsPng } = compileModel(design, palette);
  const preview = await call('canvas_draw_3d', { ...stamp, requestId, mode: 'preview', ops, model });
  ensure(preview.status === 'previewed' && preview.revision === expectedRevision &&
    preview.beadDelta === plan.beads, 'SCOPE_DENIED');
  const receipt = preview.model as { ids: string[]; offset: number[] };
  const { previewId } = preview;
  const review = await call('canvas_read_3d', { ...stamp, previewId, view: 'check', limit: 1024 });
  ensure(review.revision === expectedRevision, 'STALE_REVISION');
  ensure(review.nextCursor === null, 'LIMIT_EXCEEDED');
  if ((review.items as { id: string }[]).some(item => receipt.ids.includes(item.id))) {
    throw new ModelError('The editor flagged a new part. Widen thin details or simplify the outline and preview again.');
  }
  const next = 'Review the color maps (front, right, back) and plan.views. Check the top with canvas_render_3d and this previewId. Check singleAnchor, criticalPins and criticalSheets for weak joints, mergedColors for contrast and support.margin for tipping risk (bead pitches, positive inside). Use canvas_commit with a NEW requestId after review.';
  let image: CanvasResult;
  try {
    image = await call('canvas_render_3d', { ...stamp, previewId, view: 'iso' });
  } catch (error) {
    // An unavailable WebGL renderer must not hide a checked, still-valid preview.
    if (!(error instanceof CanvasError) || error.code !== 'INTERNAL_ERROR') throw error;
    return { ...preview, plan, viewsPng, renderError: error.code, next: 'Iso render unavailable. ' + next };
  }
  ensure(image.revision === expectedRevision && image.total === preview.total && image.png, 'SCOPE_DENIED');
  return { ...preview, plan, viewsPng, png: image.png, next };
}
