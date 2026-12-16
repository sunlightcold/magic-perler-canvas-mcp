import { Server, type Tool } from '@modelcontextprotocol/server';
import { StdioServerTransport, serveStdio } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import { version } from '../package.json';
import { updateNotice, type UpdateNotice } from './updateMonitor.mts';
import {
  CanvasError, parseTool, publicFailure, schemas, type CanvasResult, type ToolCall, type ToolName,
} from './shared.mts';

const descriptions: Record<ToolName, string> = {
  canvas_create: 'Open a blank canvas in 幻彩拼豆 only when the user asks for a new pattern. For existing work, reconnect to the original canvas. Set both dimensions (1–300) or omit both for 50×50. While processing, poll canvas_result with scope="create" and the same requestId.',
  canvas_inspect: 'Check the connected canvas, its revision, dimensions, target layer, limits, and available undo and redo IDs. Use revision as expectedRevision. Inspect again after a conflict.',
  canvas_palette: 'List bead codes and hex colors for the connected canvas. Use these codes when drawing. Pass nextCursor as cursor to read the next page.',
  canvas_read: 'Read up to 4,096 cells and their bead counts in a rectangle. Coordinates start at (0,0) in the top left. Empty cells are null. Use target for the drawing layer or composite for all visible beads.',
  canvas_render: 'Render the canvas or a rectangle as a transparent PNG at one pixel per cell. Include previewId to show a proposed edit before applying it.',
  canvas_draw: 'Draw on the target layer. Use preview to try a change or apply to record one undo step. For grid, use equal-length rows and single letters or digits as legend keys. A dot keeps a cell and an underscore erases it. Other operations use null to erase. Use a new requestId for each change and reuse it only for an identical retry.',
  canvas_commit: 'Apply a valid preview using its previewId and original revision. If the user asked to review it, wait for their approval. Generate a new preview if the canvas changed.',
  canvas_history: 'Undo or redo the latest eligible edit from this connection. Use undoOperationId or redoOperationId from canvas_inspect. A null ID means that action is unavailable.',
  canvas_result: 'Check a request with its original requestId. Supply scope="create" for a new canvas or canvasId for an edit. If the result is unknown, inspect the canvas before attempting another change.',
};

const failureMessages: Record<ReturnType<typeof publicFailure>['code'], string> = {
  CANCELLED: 'The request was cancelled.',
  COLOR_NOT_ALLOWED: 'Choose a color code from canvas_palette.',
  CREATED_NOT_BOUND: 'The new canvas is ready. Connect to it in the editor.',
  CREATE_FAILED: 'The editor could not create the canvas.',
  CREATE_IN_PROGRESS: 'Canvas creation is in progress. Check canvas_result with the original requestId.',
  EDITOR_BUSY: 'Wait for the current edit to finish or the selection to clear.',
  HISTORY_UNAVAILABLE: 'No matching edit is available to undo or redo.',
  INTERNAL_ERROR: 'The helper could not complete the request. Check the canvas before continuing.',
  INVALID_INPUT: 'Check the arguments against the tool input schema.',
  LAUNCH_FAILED: 'The helper could not open the editor. Check the browser and connection.',
  LAYER_HIDDEN: 'Show the target layer in the editor to continue.',
  LAYER_LOCKED: 'Unlock the target layer in the editor to continue.',
  LIMIT_EXCEEDED: 'Check the canvas limits and reduce the size of the request.',
  NOT_CONNECTED: 'No canvas is connected. To resume a pattern, connect it in the web editor.',
  NOT_TOP: 'Use canvas_inspect to check which edit can be undone or redone now.',
  OUT_OF_BOUNDS: 'Keep all coordinates and rectangles within the canvas.',
  PAUSED: 'Drawing is paused. Resume in the web editor to continue.',
  PREVIEW_EXPIRED: 'Generate a fresh preview and ask for approval again.',
  PROJECT_IN_USE: 'This pattern is open in another tab. Return to that tab or disconnect there.',
  RATE_LIMITED: 'Wait for retryAfterMs before making another request.',
  REQUEST_ID_CONFLICT: 'This requestId belongs to a different request. Check the original result.',
  RESULT_UNKNOWN: 'Check canvas_result with the original requestId before retrying.',
  SCOPE_DENIED: 'This operation is unavailable on the current connection.',
  SESSION_ACTIVE: 'Disconnect the current canvas before starting another connection.',
  SESSION_ENDED: 'The connection ended. Reconnect to the pattern in the editor.',
  SETUP_REQUIRED: 'Check pairing. Creating a blank canvas requires pairing with --allow-create.',
  STALE_REVISION: 'The canvas changed. Call canvas_inspect and review the latest drawing.',
  TARGET_UNAVAILABLE: 'Select an editable pixel layer in the web editor.',
  UNSUPPORTED_BOARD: 'Choose a rectangular canvas.',
  VERSION_MISMATCH: '当前助手版本与编辑器不兼容。',
};

function toolDefinition(name: ToolName): Tool {
  const json = z.toJSONSchema(schemas[name], { target: 'draft-7', io: 'input' });
  const readOnlyHint = !['canvas_create', 'canvas_draw', 'canvas_commit', 'canvas_history'].includes(name);
  return {
    name, description: descriptions[name],
    inputSchema: {
      type: 'object', additionalProperties: false, required: json.required ?? [],
      properties: z.record(z.string(), z.json()).parse(json.properties ?? {}),
    },
    annotations: { readOnlyHint, destructiveHint: !readOnlyHint && name !== 'canvas_create', openWorldHint: false },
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
  const structuredContent = { code, field, next, ...updateFields(notice),
    message: code === 'VERSION_MISMATCH' && !notice?.latest ? '网页报告画布协议不兼容。' : failureMessages[code],
    ...((code === 'RATE_LIMITED') ? { retryAfterMs: 1000 } : {}) };
  return { isError: true, structuredContent, content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }] };
}

export interface Bridge {
  call: (call: ToolCall, signal: AbortSignal) => Promise<CanvasResult>;
  close: () => void;
}

type CheckUpdates = () => Promise<UpdateNotice | undefined>;

function createServer(bridge: Bridge, checkUpdates: CheckUpdates) {
  let blocked: UpdateNotice | undefined;
  const server = new Server({ name: 'magic-perler-canvas', version }, { capabilities: { tools: {} } });
  const tools = (Object.keys(schemas) as ToolName[]).map(toolDefinition);
  server.setRequestHandler('tools/list', () => ({ tools }));
  server.setRequestHandler('tools/call', async ({ params }, { mcpReq: { signal } }) => {
    let notice: UpdateNotice | undefined;
    try {
      const call = parseTool(params.name, params.arguments ?? {});
      notice = blocked ?? await checkUpdates();
      if (notice?.status === 'required') throw new CanvasError('VERSION_MISMATCH');
      const { png, ...data } = await bridge.call(call, signal);
      const structuredContent = { ...data, ...updateFields(notice) };
      if (png && call.name !== 'canvas_render') throw new CanvasError('SCOPE_DENIED');
      return {
        structuredContent, content: [
          { type: 'text' as const, text: JSON.stringify(structuredContent) },
          ...(png ? [{ type: 'image' as const, mimeType: 'image/png', data: png }] : []),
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
