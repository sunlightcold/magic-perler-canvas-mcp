import { Server, type Tool } from '@modelcontextprotocol/server';
import { StdioServerTransport, serveStdio } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import { canvasSkills, version } from '../package.json';
import { modelSchema, ModelError } from './model/forms.mts';
import { parseDesign, previewModel } from './model/preview.mts';
import { updateNotice, type UpdateNotice } from './updateMonitor.mts';
import {
  CanvasError, parseTool, publicFailure, schemas, type CanvasResult, type ToolCall,
} from './shared.mts';

const permissionGuidance = 'Only notify the user when browserPermission is returned or you see an actual browser permission request. Relay the conditional guidance once in their language for the original canvas tab. Never infer a block from a copied hint or delay. Never ask on install or on reconnect with access. Never grant permission for the user.';
const skillGuidance = `Before drawing, load and follow ${canvasSkills['2d']} for a 2D pattern or ${canvasSkills['3d']} for a 3D scene. If missing, install the matching skill from this release in the current client following INSTALL.md. If the client cannot load it, read skills/<name>/SKILL.md from the release before drawing.`;
const toolsByName = { ...schemas, canvas_model_3d: modelSchema };
type ToolName = keyof typeof toolsByName;
const descriptions: Record<ToolName, string> = {
  canvas_model_3d: 'Use the ' + canvasSkills['3d'] + ' skill. Preview a pinned 3D figure or relief from solids and top-first patterns at multiple depths. Give each form a part name for sections such as hair, body or accessories. Omit part for painted details. Use pinFreeZones to keep pin ends off faces. Use round=true on boxes and outline patterns, hollow=true on the design to save beads. Each adjoining XZ sheet needs 3×4 or 4×3 solid overlap with a clear Y path. Budget 16,384 cells each for form volumes and panel areas, 64 parts including pins, 62 colors. Review the iso PNG and front/right/back color strip. Check plan.material, views, singleAnchor, criticalPins, criticalSheets and support.margin (positive inside the footprint). Pin coordinates are local (add model.offset). Inspect top via canvas_render_3d with previewId. Refine with a fresh requestId or use canvas_commit after review. Use canvas_draw_3d for custom joints or precise edits.',
  canvas_create: 'For a new pattern in 幻彩拼豆 call this directly. For 3D set kind="3d" and omit dimensions, then use canvas_model_3d for solid figures or canvas_draw_3d for custom panels. For 2D omit kind. Set both 2D dimensions (1–300) or omit both for 50×50. The blank editor opens and connects automatically. While processing, poll canvas_result with scope="create" and the same requestId.',
  canvas_connect: 'Connect directly in the open editor without launching a page. Call even if already connected. Use kind="3d" for a 3D scene, default 2D. For first use, after a helper restart or when the 30-minute recognition window expires, opening AI in the editor enables discovery for 90 seconds. Without editorRef, focus selects the latest editor of that kind within a browser profile. For multiple profiles use a copied prompt. Pass the 12 lowercase hex digits after # as editorRef and browserAccess only if copied with it. Never guess or drop a specific target. Poll canvas_inspect while connecting. Stop if the target is unavailable. Use canvas_create directly for new drawings.',
  canvas_inspect: 'Check the connected canvas, revision, limits and undo/redo IDs. For 3D inspect the bounds, bead and part counts, then use canvas_read_3d for parts, cells, checks, joints and packed boards. For 2D inspect dimensions and pixel layers (zero-based, bottom to top). If state is connecting, wait retryAfterMs and inspect again. Use revision as expectedRevision. Inspect again after a conflict.',
  canvas_palette: 'List bead codes and hex colors for the connected canvas. Pass nextCursor as cursor until null. Palettes can differ even under the same brand. For exact copies, verify used codes and hex values against the destination before drawing.',
  canvas_read: 'Read up to 4,096 cells and their bead counts in a rectangle. Coordinates start at (0,0) in the top left. Empty cells are null. Use target for the drawing layer or composite for all visible beads.',
  canvas_render: 'Render the canvas or a rectangle as a transparent PNG at one pixel per cell. Include previewId to show a proposed edit before applying it.',
  canvas_layer: 'Manage pixel layers in this canvas. create adds and selects a blank layer, optionally with name. select requires a zero-based index from canvas_inspect.layers. Other actions use index or the active pixel layer. rename requires name. Use show or unlock before drawing on hidden or locked layers. Switching layers needs no reconnection.',
  canvas_draw: 'Use the ' + canvasSkills['2d'] + ' skill. Draw on the active pixel layer, or use newLayer=true to draw on a fresh layer in one undo step. Use apply directly unless the user requests a preview. For live drawing, apply successive coherent batches. Use preview to try a change or apply to record one undo step. For grid, use equal-length rows and single letters or digits as legend keys. A dot keeps a cell and an underscore erases it. Other operations use null to erase. Use a new requestId for each change and reuse it only for an identical retry.',
  canvas_read_3d: 'Read visible 3D parts or a previewId. objects gives handles, parents and hole axes. cells gives world points, codes and owners. check flags splits, islands and weak cells. joints reports touching pairs, shared faces, bracketed tabs (slots) and pass-through tabs (through). Check assembly order separately. boards packs connected planar parts by component on 104×104 sheets, one-cell gap, one sheet per call. Returns counts, labels and zero-based top-left bounds. Split free bodies first. Follow nextCursor.',
  canvas_render_3d: 'Render the visible beads or a previewId as PNG. Use front, right and back to review silhouettes, details and exposed pins, top for support, and iso for overall assembly. The camera never moves the model.',
  canvas_draw_3d: 'Use the ' + canvasSkills['3d'] + ' skill. For custom panels, send model: {"name":"…"} with one panel per connected sheet. This centers the assembly on the 50×50 floor at Z=0, groups the parts and names each face. Set model.partNames in panel order for semantic names such as head or tail, with null for automatic names. Repeat a label in model.partGroups to group related pieces, one entry per part. For live batches draw in world coordinates, then send model with a single group op listing only the finished part ids in order. Use model.placement="world" to keep positions. Omit model for literal edits. Use palette codes and integer [x,y,z] in -127…127. Panels take origin, plane (xz front/back, yz sides, xy base/top), equal-width rows and a legend mapping symbols to codes. Rows follow positive axes, bottom-up on walls. Dot leaves a gap. Use complementary tabs and slots, avoid overlaps and check insertion. cells, line and box add by default, paint existing beads or erase without code. grid supports depth and _ to erase. Read objects to move, rotate by quarter turns, hollow, split, group or ungroup. Each apply is one undo. Review via preview and canvas_commit. Retry only identical inputs with the same requestId.',
  canvas_commit: 'Apply a valid preview using its previewId and original revision. If the user asked to review it, wait for their approval. Generate a new preview if the canvas changed.',
  canvas_history: 'Undo or redo one step in the current editor history, including manual changes. Omit operationId for the latest step or provide the matching ID from canvas_inspect to guard against undoing a different edit.',
  canvas_result: 'Check a request with its original requestId. Supply scope="create" for a new canvas or canvasId for an edit. If the result is unknown, inspect the canvas before attempting another change.',
};

const failureMessages: Record<ReturnType<typeof publicFailure>['code'], string> = {
  CANCELLED: 'The request was cancelled.',
  COLLISION: 'Check occupied cells. Leave matching gaps for tabs or move the part to a free position.',
  OBJECT_LOCKED: 'The operation touches a locked or hidden object.',
  INVALID_GEOMETRY: 'Check the shape, orientation and selection. Each panel needs a single edge-connected sheet.',
  COLOR_NOT_ALLOWED: 'Check the destination canvas_palette, following nextCursor until null. For an exact copy, stop if a required color is missing and ask the user to enable it in the editor. Never substitute a color silently.',
  CREATED_NOT_BOUND: 'The new canvas is ready. Connect to it in the editor.',
  CREATE_FAILED: 'The editor could not create the canvas.',
  CREATE_IN_PROGRESS: 'Canvas creation is in progress. Check canvas_result with the original requestId.',
  DISCOVERY_UNAVAILABLE: 'Local canvas discovery ports are unavailable. Retry when a pending connection finishes. Keep the current editor open.',
  EDITOR_BUSY: 'Wait for the current edit to finish or the selection to clear.',
  HISTORY_UNAVAILABLE: 'No matching edit is available to undo or redo.',
  INTERNAL_ERROR: 'The helper could not complete the request. Check the canvas before continuing.',
  INVALID_INPUT: 'Check the arguments against the tool input schema.',
  LAUNCH_FAILED: 'The editor could not connect. Check that the browser opened the requested editor. To reconnect, open AI in that editor and copy a fresh prompt.',
  LAYER_HIDDEN: 'Use canvas_layer to show or select a visible layer.',
  LAYER_LOCKED: 'Use canvas_layer to unlock or select an editable layer.',
  LIMIT_EXCEEDED: 'Check the canvas limits and reduce the size of the request.',
  NOT_CONNECTED: 'No canvas is connected. Use canvas_connect for the open web editor or canvas_create for a new drawing. If a copied editorRef failed, stop. Never substitute another tab.',
  NOT_TOP: 'Use canvas_inspect to check which edit can be undone or redone now.',
  OUT_OF_BOUNDS: 'Keep all coordinates and rectangles within the canvas.',
  PAUSED: 'Drawing is paused. Resume in the web editor to continue.',
  PREVIEW_EXPIRED: 'Generate a fresh preview based on the latest editor state.',
  PROJECT_IN_USE: 'This pattern is open in another tab. Return to that tab or disconnect there.',
  RATE_LIMITED: 'Wait for retryAfterMs before making another request.',
  REQUEST_ID_CONFLICT: 'This requestId belongs to a different request. Check the original result.',
  RESULT_UNKNOWN: 'Check canvas_result with the original requestId before retrying.',
  SCOPE_DENIED: 'This operation is unavailable on the current connection.',
  SESSION_ACTIVE: 'Disconnect the current canvas before starting another connection.',
  SESSION_ENDED: 'The connection ended. Reconnect to the pattern in the editor.',
  SETUP_REQUIRED: 'Check that the local helper directory is private and writable.',
  STALE_REVISION: 'The canvas changed. Call canvas_inspect and review the latest drawing.',
  TARGET_UNAVAILABLE: 'Use canvas_layer to select or create a pixel layer.',
  UNSUPPORTED_BOARD: 'Choose a rectangular canvas.',
  VERSION_MISMATCH: '当前助手版本与编辑器不兼容。',
};

function toolDefinition(name: ToolName): Tool {
  const json = z.toJSONSchema(toolsByName[name], { target: 'draft-7', io: 'input' });
  const readOnlyHint = !['canvas_model_3d', 'canvas_connect', 'canvas_create', 'canvas_layer', 'canvas_draw', 'canvas_draw_3d', 'canvas_commit', 'canvas_history'].includes(name);
  return {
    name, description: descriptions[name] + (name === 'canvas_inspect' || name === 'canvas_create'
      ? ' ' + permissionGuidance : ''),
    inputSchema: {
      type: 'object', additionalProperties: false, required: json.required ?? [],
      properties: z.record(z.string(), z.json()).parse(json.properties ?? {}),
    },
    annotations: { readOnlyHint, destructiveHint: !readOnlyHint && !['canvas_create', 'canvas_connect', 'canvas_model_3d'].includes(name), openWorldHint: false },
  };
}

function updateFields(notice?: UpdateNotice) {
  if (!notice) return {};
  return { update: { ...notice, message: '请告知用户，' + notice.message } };
}

function failure(error: unknown, notice?: UpdateNotice) {
  const { code, field } = publicFailure(error);
  const next = code === 'VERSION_MISMATCH' ? 'update' : code === 'STALE_REVISION' ? 'inspect'
    : code === 'RESULT_UNKNOWN' ? 'check_result' : 'review';
  const structuredContent = {
    code, field, next, ...updateFields(notice),
    ...(error instanceof ModelError && { hint: error.hint, at: error.at }),
    message: code === 'VERSION_MISMATCH' && !notice?.latest ? '网页报告画布协议不兼容。' : failureMessages[code],
    ...((code === 'RATE_LIMITED') ? { retryAfterMs: 1000 } : {})
  };
  return { isError: true, structuredContent, content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }] };
}

export interface Bridge {
  call: (call: ToolCall, signal: AbortSignal) => Promise<CanvasResult>;
  close: () => void;
}

type CheckUpdates = (name: ToolName) => Promise<UpdateNotice | undefined>;

function createServer(bridge: Bridge, checkUpdates: CheckUpdates) {
  let blocked: UpdateNotice | undefined;
  const server = new Server({ name: 'magic-perler-canvas', version }, { capabilities: { tools: {} }, instructions: skillGuidance + ' ' + permissionGuidance });
  const tools = (Object.keys(toolsByName) as ToolName[]).map(toolDefinition);
  server.setRequestHandler('tools/list', () => ({ tools }));
  server.setRequestHandler('tools/call', async ({ params }, { mcpReq: { signal } }) => {
    let notice: UpdateNotice | undefined;
    try {
      const call = params.name === 'canvas_model_3d'
        ? { name: 'canvas_model_3d' as const, args: parseDesign(params.arguments ?? {}) }
        : parseTool(params.name, params.arguments ?? {});
      notice = blocked ?? await checkUpdates(call.name);
      if (notice?.status === 'required') throw new CanvasError('VERSION_MISMATCH');
      const { png, viewsPng, ...data } = call.name === 'canvas_model_3d'
        ? await previewModel(bridge, call.args, signal) : await bridge.call(call, signal);
      const structuredContent = { ...data, ...updateFields(notice) };
      if (png && !['canvas_render', 'canvas_render_3d', 'canvas_model_3d'].includes(call.name)) throw new CanvasError('SCOPE_DENIED');
      return {
        structuredContent, content: [
          { type: 'text' as const, text: JSON.stringify(structuredContent) },
          ...(png ? [{ type: 'image' as const, mimeType: 'image/png', data: png }] : []),
          ...(call.name === 'canvas_model_3d' && typeof viewsPng === 'string'
            ? [{ type: 'image' as const, mimeType: 'image/png', data: viewsPng }] : []),
        ],
      };
    } catch (error) {
      if (publicFailure(error).code === 'VERSION_MISMATCH') {
        if (!blocked) {
          blocked = notice?.status === 'required' ? notice : updateNotice();
          bridge.close();
        }
        return failure(error, blocked);
      }
      return failure(error, notice);
    }
  });
  return server;
}

export function serve(bridge: Bridge, checkUpdates: CheckUpdates) {
  const transport = new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 1024 * 1024 });
  const service = serveStdio(() => createServer(bridge, checkUpdates), { transport });
  const close = () => {
    bridge.close();
    void service.close();
  };
  process.stdin.once('end', close);
  process.once('SIGTERM', close);
  process.once('SIGINT', close);
}
