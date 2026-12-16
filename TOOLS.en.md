# Canvas tools and drawing examples

[简体中文](TOOLS.md) · **English**　|　[Home](README.en.md) · [Installation](INSTALL.en.md) · [Development and testing](VERIFICATION.en.md)

The tools work on the connected canvas, including unsaved edits in the web editor. The canvas protocol is `canvas.v1`. Call MCP `tools/list` for tool descriptions and input schemas.

[Tool reference](#tool-reference) · [Draw a lighthouse](#draw-a-lighthouse) · [Drawing operations](#drawing-operations) · [Recolor and undo](#preview-a-recolor-and-undo-it) · [Error handling](#error-handling)

## Tool reference

| Tool | Required inputs | Optional or conditional inputs | Usage and results |
| --- | --- | --- | --- |
| `canvas_create` | `requestId` | `width`, `height` | Create a blank local canvas. Omit both dimensions for 50 × 50 cells or supply both as integers from 1 to 300. Returns `processing` or `ready` |
| `canvas_inspect` | None | None | Pass `{}` for the state, canvas ID, revision, dimensions, target layer, limits, and available undo and redo IDs. A paused canvas returns only `state: "paused"` |
| `canvas_palette` | `canvasId`, `expectedRevision` | `cursor`, `limit` | Read codes and hex values from `colors`. Pass `nextCursor` as the next `cursor` until it is `null`. The default page size is 64 colors, with a maximum of 128 |
| `canvas_read` | `canvasId`, `expectedRevision`, `view`, `rect` | None | Read `rows`, per-color `counts`, and the bead `total` in a rectangle of up to 4,096 cells. Empty cells are `null` |
| `canvas_render` | `canvasId`, `expectedRevision`, `view` | `rect`, `previewId` | View the canvas or a preview. Returns dimensions, bead count, and a transparent PNG at one pixel per cell, up to 1,024 pixels per side and 1 MiB compressed |
| `canvas_draw` | `canvasId`, `expectedRevision`, `requestId`, `mode`, `ops` | None | Use `preview` to try a change or `apply` to draw directly. Returns `previewed`, `applied`, or `no_change` |
| `canvas_commit` | `canvasId`, `expectedRevision`, `requestId`, `previewId` | None | Apply a valid preview without resending the operations. Returns `applied` and an `operationId` |
| `canvas_history` | `canvasId`, `expectedRevision`, `requestId`, `action`, `operationId` | None | Use `undo` or `redo`. Returns the action, operation ID, and new revision |
| `canvas_result` | `requestId` | `canvasId` or `scope` | Look up a request’s status and result. Provide exactly one of `scope: "create"` for creation or `canvasId` for other requests |

### Reading and writing a canvas

- **Canvas and revision.** Use `canvasId` and `revision` from `canvas_inspect` as `canvasId` and `expectedRevision`. After each successful edit, use the returned revision. The canvas ID is valid for the current connection.
- **Layers.** Use `view: "target"` for the drawing layer. A `pending` target reads as empty until the first change creates the layer. A `ready` target is available for drawing. A `blocked` target cannot be edited yet. Use `view: "composite"` to read the beads visible across layers.
- **Coordinates and colors.** The origin `(0,0)` is at the top left. The `x` axis runs right and `y` runs down. Specify `rect` with integers, for example `{"x":0,"y":0,"width":3,"height":2}`. Keep the rectangle within the canvas. Color codes are case-sensitive and come from the current palette.
- **Request IDs.** Give every creation, preview, and write a unique `requestId` of 1–64 ASCII letters, digits, underscores, or hyphens. Reuse the original ID for a lookup or an identical retry.
- **Responses.** Read `structuredContent` or the equivalent JSON in the text block. `canvas_render` also returns an `image/png` block. Check `isError`, `code`, and the optional `field` on failure.

## Draw a lighthouse

1. When the user asks for a new pattern and pairing enabled `--allow-create`, call `canvas_create({"requestId":"beacon-01","width":31,"height":31})`. For `processing`, wait `retryAfterMs` between calls to `canvas_result({"scope":"create","requestId":"beacon-01"})` until `ready`. For existing work, connect to that pattern and start at step 2.
2. Call `canvas_inspect({})`. Check that `state` is `active` and the target is `ready` or `pending`. Verify the sample’s MARD codes with `canvas_palette`.
3. Choose [Lighthouse at sunset](examples/beacon.json) or [Lighthouse by moonlight](examples/moonlight.json). Pass the file’s `mode` and `ops` to `canvas_draw` along with `canvasId`, `expectedRevision`, and a new `requestId`.
4. Both samples default to a preview. Call `canvas_render` with `view: "composite"`, the original revision, and the returned `previewId`. After approval, call `canvas_commit` with the same revision and preview ID and a fresh request ID. For direct drawing, choose `mode: "apply"` in step 3.
5. Check the counts with `canvas_read` at the new revision. On an empty 31 × 31 layer, each sample uses 785 beads in 12 colors. They share a silhouette and differ in 467 cells.

## Drawing operations

`canvas_draw` applies `ops` in order to a single draft. This example needs a canvas at least 5 × 5 cells and a palette containing `A1`, `A2`, and `B1`.

```json
[
  {"kind":"grid","x":0,"y":0,"legend":{"a":"A1","b":"B1"},"rows":[".a.b.","ababa","_aaa_"]},
  {"kind":"cells","cells":[{"x":1,"y":3,"code":"A2"},{"x":2,"y":3,"code":null}]},
  {"kind":"line","from":{"x":0,"y":4},"to":{"x":4,"y":4},"code":"B1"},
  {"kind":"rect","rect":{"x":1,"y":1,"width":3,"height":3},"fill":false,"code":"A1"},
  {"kind":"flood","x":2,"y":2,"rect":{"x":1,"y":1,"width":3,"height":3},"code":"B1"},
  {"kind":"replace","rect":{"x":0,"y":0,"width":5,"height":5},"from":"A1","to":"A2"}
]
```

| Operation | Usage |
| --- | --- |
| `grid` | Draw equal-length rows. Each legend key is one ASCII letter or digit. Use `.` to keep a cell and `_` to erase it |
| `cells` | Set individual cells by coordinate and color code |
| `line` | Draw a straight line including both endpoints |
| `rect` | Use `fill: true` for a solid rectangle or `false` for an outline |
| `flood` | Fill matching cells connected to the starting cell horizontally or vertically within the rectangle |
| `replace` | Change `from` to `to` within a rectangle on the target layer |

For operations other than `grid`, set `code: null` or, for a replacement, `to: null` to erase beads and reveal the layer underneath.

A batch can contain up to 64 operations, 256 KiB of arguments, and 16,384 cells of work. Grids, rectangles, and flood fills count the entire specified area. One invalid operation cancels the batch. Split larger drawings into regions. Each batch that changes the layer can be undone separately.

`changedCells` counts cells changed on the target layer. `visibleChangedCells` counts changes in the composite. `beadDelta` is the net change in bead count. A `no_change` result creates neither a layer nor an undo entry.

## Preview a recolor and undo it

Start with a new, empty 3 × 2 canvas. In the JavaScript below, the MCP client’s `call` function returns the full tool response and throws on `isError`. The client implements `userApproves` to show the image and wait for explicit approval. Use the sample request IDs for a single run.

### 1. Place six beads and check the counts

```js
const data = async (tool, args) => (await call(tool, args)).structuredContent
const current = s => ({ canvasId: s.canvasId, expectedRevision: s.revision })
const rect = { x: 0, y: 0, width: 3, height: 2 }
const read = s => data('canvas_read', { ...current(s), view: 'composite', rect })
const state = await data('canvas_inspect', {})
const seed = await data('canvas_draw', {
  ...current(state), requestId: 'six', mode: 'apply',
  ops: [{ kind: 'grid', x: 0, y: 0, legend: { a: 'A1', b: 'A2', c: 'B1' }, rows: ['aba', 'cab'] }]
})
const before = await read(seed)
```

### 2. Preview the change and apply it after approval

```js
const trial = await data('canvas_draw', {
  ...current(seed), requestId: 'trial', mode: 'preview',
  ops: [{ kind: 'replace', rect, from: 'A1', to: 'A2' }]
})
let applied
if (trial.status === 'previewed') {
  const preview = await call('canvas_render', {
    ...current(seed), view: 'composite', previewId: trial.previewId
  })
  const during = await read(seed)
  const image = preview.content.find(block => block.type === 'image')
  if (image && await userApproves(image)) {
    applied = await data('canvas_commit', {
      ...current(seed), requestId: 'approved', previewId: trial.previewId
    })
    const after = await read(applied)
  }
}
```

The preview affects three cells. The canvas stays unchanged until the user approves. Each connection keeps only the latest preview for up to 120 seconds. After a pause, manual edit, target change, or disconnect, generate a fresh preview and ask again.

### 3. Undo when the user asks

```js
async function undoRecolor(applied) {
  if (applied?.status !== 'applied') return
  const latest = await data('canvas_inspect', {})
  if (latest.state !== 'active' || latest.canvasId !== applied.canvasId ||
      latest.undoOperationId !== applied.operationId) return
  const reverted = await data('canvas_history', {
    ...current(latest), requestId: 'undo', action: 'undo', operationId: applied.operationId
  })
  return read(reverted)
}
```

Call `undoRecolor(applied)` when the user asks to undo the recolor. If they have drawn another stroke since then, the function leaves that stroke intact. For redo, use the `redoOperationId` from `canvas_inspect`. A `null` ID means the corresponding action is unavailable.

| Stage | A1 | A2 | B1 | Total |
| --- | ---: | ---: | ---: | ---: |
| Initial drawing | 3 | 2 | 1 | 6 |
| Original canvas during preview | 3 | 2 | 1 | 6 |
| After approval and application | 0 | 5 | 1 | 6 |
| After undo | 3 | 2 | 1 | 6 |

`counts` omits colors with a count of zero.

## Error handling

| Status or error | Next step |
| --- | --- |
| `SETUP_REQUIRED`, `NOT_CONNECTED`, `SESSION_ENDED` | Check [pairing and connection](INSTALL.en.md#first-time-pairing). Reconnect to the original pattern to resume drawing |
| `SESSION_ACTIVE`, `PROJECT_IN_USE` | End the previous connection before switching, or return to the tab using the pattern |
| `CREATED_NOT_BOUND` | Open the newly created pattern and connect manually |
| `PAUSED`, `EDITOR_BUSY` | Wait for the user to resume, finish the current action, or clear the selection, then inspect again |
| `STALE_REVISION`, `PREVIEW_EXPIRED` | Read the canvas again, generate a fresh preview, and ask for approval again |
| `INVALID_INPUT`, `OUT_OF_BOUNDS`, `COLOR_NOT_ALLOWED` | Check `field`, canvas bounds, and the palette. Correct the input before submitting again |
| `NOT_TOP`, `HISTORY_UNAVAILABLE` | Leave the drawing as it is and check which actions can be undone or redone |
| `RESULT_UNKNOWN`, `REQUEST_ID_CONFLICT` | Look up the original ID with `canvas_result` and check the canvas. Wait until the outcome is clear before retrying |
| `RATE_LIMITED`, `LIMIT_EXCEEDED` | Wait `retryAfterMs` or split an oversized drawing into smaller batches |
| `VERSION_MISMATCH` | Pause calls, check that the pattern is saved, and follow the [upgrade guide](INSTALL.en.md#check-for-updates-and-upgrade) |

The limits are 5 new writes and 2 renders per second, and 3 creation attempts per minute. Reconnect after 1,024 write requests in one connection. When a result includes `update.status = "available"`, tell the user the version and release URL and continue processing the result.
