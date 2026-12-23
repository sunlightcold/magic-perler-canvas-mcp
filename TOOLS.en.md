# Canvas tools and drawing examples

[简体中文](TOOLS.md) · **English**　|　[Home](README.en.md) · [Installation](INSTALL.en.md) · [Development and testing](VERIFICATION.en.md)

The tools work on the connected canvas, including unsaved edits in the web editor. The canvas protocol is `canvas.v2`. Call MCP `tools/list` for tool descriptions and input schemas.

[Tool reference](#tool-reference) · [Draw in 3D](#draw-in-3d) · [Draw a lighthouse](#draw-a-lighthouse) · [Drawing operations](#drawing-operations) · [Recolor and undo](#preview-a-recolor-and-undo-it) · [Error handling](#error-handling)

## Tool reference

On first use, after a helper restart or more than 30 minutes after the last connection, open **AI** in the original editor and connect within 90 seconds. Use a copied prompt when working across browsers or profiles.

Tell the user once in chat only if `canvas_inspect` returns `browserPermission` or the browser actually requests consent. A delay, timeout or reconnect alone does not indicate a permission issue.

| Tool | Required inputs | Optional or conditional inputs | Usage and results |
| --- | --- | --- | --- |
| `canvas_connect` | None | `editorRef`, `kind`, `browserAccess` | Defaults to 2D. Pass `kind: "3d"` for 3D. Without a reference, each browser profile selects its most recently used editor of that kind. For a copied prompt, pass the 12 lowercase hex digits after `#` as `editorRef` and include `browserAccess` only if present. Stop if that tab has closed or reloaded. Never retry without the reference. For `processing`, poll `canvas_inspect` at `retryAfterMs` while `connecting`, up to `expiresInMs`. |
| `canvas_create` | `requestId` | `width`, `height`, `kind` | Create a blank local canvas and switch to it. For 3D pass `kind: "3d"` without dimensions. For 2D omit both dimensions for 50 × 50 cells or supply both as integers from 1 to 300. Returns `processing` or `ready` |
| `canvas_inspect` | None | None | Pass `{}` for the state, canvas ID, revision, dimensions, target layer, limits, and available undo and redo IDs. A paused canvas returns only `state: "paused"` |
| `canvas_palette` | `canvasId`, `expectedRevision` | `cursor`, `limit` | Read codes and hex values from `colors`. Pass `nextCursor` as the next `cursor` until it is `null`. The default page size is 64 colors, with a maximum of 128 |
| `canvas_read` | `canvasId`, `expectedRevision`, `view`, `rect` | None | Read `rows`, per-color `counts`, and the bead `total` in a rectangle of up to 4,096 cells. Empty cells are `null` |
| `canvas_render` | `canvasId`, `expectedRevision`, `view` | `rect`, `previewId` | View the canvas or a preview. Returns dimensions, bead count, and a transparent PNG at one pixel per cell, up to 1,024 pixels per side and 1 MiB compressed |
| `canvas_layer` | `canvasId`, `expectedRevision`, `requestId`, `action` | `index`, `name` | Create, select, or edit a pixel layer. Returns the new revision and layer list |
| `canvas_draw` | `canvasId`, `expectedRevision`, `requestId`, `mode`, `ops` | `newLayer` | Draw directly with `apply`, or use `preview` when requested. Set `newLayer: true` to create and draw in a single undo step |
| `canvas_read_3d` | `canvasId`, `expectedRevision`, `view` | `cursor`, `limit`, `previewId` | Page through `objects`, `cells`, `check` or `joints`. Default 256 items, maximum 1,024. For `boards` each call returns up to one board |
| `canvas_render_3d` | `canvasId`, `expectedRevision`, `view` | `previewId` | Model-only PNG in `iso`, `front`, `right`, `back` or `top` view |
| `canvas_model_3d` | `canvasId`, `expectedRevision`, `requestId`, `name`, `forms` | `placement`, `hollow`, `pinFreeZones` | Plan sections, pins and bead savings. Review the isometric view and three color maps before canvas_commit |
| `canvas_draw_3d` | `canvasId`, `expectedRevision`, `requestId`, `mode`, `ops` | `model` | Center, name and group a model. Use `apply` to draw or `preview` to review the batch |
| `canvas_commit` | `canvasId`, `expectedRevision`, `requestId`, `previewId` | None | Apply a valid preview without resending the operations. Returns `applied` and an `operationId` |
| `canvas_history` | `canvasId`, `expectedRevision`, `requestId`, `action` | `operationId` | `undo` or `redo` the latest step in this editor. Supply an ID to require a matching step |
| `canvas_result` | `requestId` | `canvasId` or `scope` | Look up a request’s status and result. Provide exactly one of `scope: "create"` for creation or `canvasId` for other requests |

### Reading and writing a canvas

Compatible editors show larger 2D writes and additive 3D batches locally. The counter covers the current batch only. A preview leaves the canvas unchanged. A completed batch adds one history entry. No progress polling is needed.

- **Canvas and revision.** Use `canvasId` and `revision` from `canvas_inspect` as `canvasId` and `expectedRevision`. After each successful edit, use the returned revision. The canvas ID is valid for the current connection.
- **Layers.** `canvas_inspect.layers` lists pixel layers from bottom to top, starting at index 0. Look for `active` to find the current layer. Use `view: "target"` to read it or `view: "composite"` to read the visible beads.
- **Switch layers.** Call `canvas_layer` with `create` and an optional `name` to create and select a blank layer. Use `select` with `index` to switch. Other actions apply to the current layer unless you specify an index. Use the latest layer list and revision after every change.
- **Layer actions.** Use `duplicate`, `rename` (requires `name`), `moveUp`, `moveDown`, `mergeDown`, `hide`, `show`, `lock`, `unlock`, `clear`, or `remove`. Show or unlock a blocked target, or create a new layer. Selecting a layer keeps the connection and adds no undo step.
- **Undo and redo.** Omitting the operation ID uses the latest step, including manual edits. Supply an `operationId` to avoid undoing a later edit.
- **Coordinates and colors.** The origin `(0,0)` is at the top left. The `x` axis runs right and `y` runs down. Specify `rect` with integers, for example `{"x":0,"y":0,"width":3,"height":2}`. Keep the rectangle within the canvas. Color codes are case-sensitive and come from the current palette.
- **Request IDs.** Give every creation, preview, and write a unique `requestId` of 1–64 ASCII letters, digits, underscores, or hyphens. Reuse the original ID for a lookup or an identical retry.
- **Responses.** Read `structuredContent` or the equivalent JSON in the text block. Both `canvas_render` and `canvas_render_3d` include an `image/png` block. Check `isError`, `code`, and the optional `field` on failure.

## Draw in 3D

### Automatic layered models

Use `pinFreeZones` to protect up to 16 rectangles, for example `[{"x":-4,"z":12,"width":9,"height":6}]`. Each starts at a lower-left corner in local XZ with width and height in beads. Both cells of each pin avoid these areas at every depth. Leave enough room to connect all sheets.

Try `canvas_model_3d` for figures, ornaments and reliefs. Connect to a 3D scene and substitute the ID and revision from `canvas_inspect`.

```json
{
  "canvasId":"current", "expectedRevision":1, "requestId":"trial1", "name":"Star candy",
  "hollow":true,
  "forms":[
    {"kind":"box","part":"Candy","round":true,"origin":[0,0,0],"size":[13,7,11],"color":"#E86C31"},
    {"kind":"pattern","origin":[4,0,4],"rows":["aabaa","abbba","aabaa"],"legend":{"a":"#E86C31","b":"#FFED80"}}
  ]
}
```

1. Compose solids, patterns and raised details in order. Later forms overwrite earlier ones. For `box`, `ellipsoid` and upright `cylinder`, specify the lower front left `origin` and `size` as width, depth and height. X goes right, Y back and Z up. Use `placement:"world"` to keep coordinates instead of centering on the floor.
2. Write equal-width `pattern` rows **top first**. Optional `depth` extends along Y and defaults to 1. A dot skips a cell. Use current codes, `#RRGGBB` for the nearest opaque Oklab match or `erase` to carve the new design. The tool cannot read image files or erase existing objects.
3. Give each form a `part` name of up to 56 characters. Unlabeled paint keeps the section underneath. The helper splits connected XZ regions by section and tries to keep a shared support when needed. Overlap adjacent sheets by a solid 3×4 or 4×3 area with front or back access for a two-bead pin.
4. Use `round:true` on a box for rounded edges or on a pattern to trim single-bead tips on solid shoulders. Paint fine details separately. Set `hollow:true` on the design to remove interior beads while keeping surfaces, slot rims and supports. Both options default to off.
5. After reviewing the preview and the checks below, call `canvas_commit` with the original revision, `previewId` and a new request ID. Wait for approval if requested. One undo removes the assembly. See the [full robot example](examples/red-bot.json).

| Preview `plan` | What to check |
| --- | --- |
| `material`, `beads`, `counts` | Subtract `removed` from `solid` for the final `beads` including pins. See `counts` by color code and `mergedColors` for lost contrast |
| `sections`, `joints` | Sheet numbers per section, sheets per pin and insertion side `from`. Sheets and pins each start at 1. Add `model.offset` to pin origins for world coordinates |
| `views` | Color maps show the new model from the front, right and back, left to right. Each view reports visible cells, color count, `pinBeads` and `exposedPins`. Use `canvas_render_3d` with the same `previewId` to check the scene and top view |
| `singleAnchor`, `criticalPins` | Sheets held by one pin and pins whose removal separates the assembly. Widen overlaps to make space for a second pin |
| `criticalSheets` | One-based sheet numbers whose failure would disconnect other sheets. Bridge the same sections at another depth |
| `support` | `center` is the projected XY center of mass in local coordinates. `contacts` counts bottom beads. `margin` is the minimum signed clearance to the supporting lines of the footprint in bead pitches. Positive is inside, zero on the boundary, negative outside and `null` means no supporting area |
| `centerInsideBase` | Assumes equal mass and tests the projected center against the convex hull of bottom bead centers. Check other objects for interference and test fit and shrinkage with real beads |

Allow up to 64 forms, 62 input colors and 64 parts including pins. The sum of form box volumes and the sum of panel areas must each fit 16,384 cells. Use `hint` and local `at` coordinates to revise geometry and retry with a new request ID. Check `renderError` if the isometric render is unavailable.

### Custom panels, hollow shells and edits

Use `canvas_create({"kind":"3d","requestId":"start-3d"})` for a blank scene and wait for `ready`. For an open scene use `canvas_connect({"kind":"3d"})`, adding `editorRef` if supplied. Omitting `kind` selects 2D. After switching, read the new `canvasId` and `revision` with `canvas_inspect` and pick colors from `canvas_palette`.

For a new model, pass `model: {"name":"Cat"}` alongside `ops` and use one `panel` per sheet. The editor centers the occupied beads on the 50 × 50 grid and rests the base at Z=0. It groups multiple parts under the model name and labels them by position and hole axis. To specify names in panel order, use `model: {"name":"Cat","partNames":["Face","Tail",null]}`. Each name can contain up to 64 characters. Use `null` for an automatic name.

For live batches or existing parts, read `objects` with `canvas_read_3d`. Send `model` with one `group` operation listing only the chosen planar part `ids`. Names follow the order of `ids`. Set `model.placement` to `"world"` to keep positions. Omit `model` for direct world edits. The `model` receipt includes `groupId`, part `ids`, `partNames` and the translation `offset`. Undo restores the entire batch.

Choose the front of the design first. Use one `panel` per connected sheet to fuse separately. Holes run perpendicular to the sheet. Use integer `[x,y,z]` coordinates from −127 to 127 with Z up. Columns and rows advance along the positive axes of the plane.

| Part | `plane` | Columns, rows | Hole axis |
| --- | --- | --- | --- |
| Front and back | `xz` | X, Z from bottom to top | Y |
| Sides | `yz` | Y, Z from bottom to top | X |
| Top and base | `xy` | X, Y | Z |

1. Call `canvas_draw_3d` with `canvasId`, `expectedRevision`, a fresh `requestId` and `mode: "apply"`. A notched front panel can use `ops: [{"kind":"panel","origin":[0,0,0],"plane":"xz","rows":["aa...aa","aaaaaaa","aaaaaaa"],"legend":{"a":"A1"}}]`. Use equal-width rows. Letters or digits map to color codes and `.` leaves a gap. Each sheet must be one bead thick and connected by edges. Overlaps or disconnected sheets reject the whole batch.
2. Match each tab to a slot. Assign each seam position to a single part. Leave clearance to slide tabs and pins into place. Each batch appears immediately and has its own undo step. For review use `mode: "preview"`, then read, render or commit the `previewId`.
3. Check the holes in front, right and top views with `canvas_render_3d`. Use `canvas_read_3d` with `objects` to inspect part IDs and world-space hole axes, and `cells` to check seams. The `check` view flags unsplit bodies, islands, weak points and single beads. Verify assembly order and physical tolerances separately. Save in the editor.

For free drawing, `cells`, `line` and `box` add beads in empty spaces by default. The default `axis` is `z`. Use `paint` to recolor existing beads or `erase` without a code to remove them. In a `grid`, `depth` extends along the remaining positive axis, `.` skips, and `_` erases. Object operations are `move`, `rotate` (quarter turns), `hollow`, `split`, `group` and `ungroup`. Splitting separates sheets. Design the joints yourself.

### Boards and joints

Set `model.partGroups` in part order, for example `["Left wing","Right wing","Left wing","Right wing",null]`. Repeated names form subassemblies. Singletons and null entries stay under the root. For layered models with multiple sections, set `part` on the forms to group their sheets and pins automatically. Use `parent` in `objects` to follow the hierarchy.

Read either view at the current revision. Add `previewId` to inspect a proposed edit. Pass `nextCursor` back as `cursor` until it is `null`.

| Read view | Result |
| --- | --- |
| `joints` | Each pair has temporary IDs `a` and `b` and a shared face count `faces`. The `kind` is `parallel` for face contact, `edge` for coplanar edges, `cross` for perpendicular panels or `contact` for a pair involving a free body |
| `boards` | `total` counts boards. Each `items` array holds at most one board with a one-based `number`, grid `side`, `beads` and per-color `counts`. Each entry in `parts` has `id`, `parent`, `label`, `beads`, top-left `x,y`, `width,height` and starting label column `labelX`. Coordinates are zero-based |

For perpendicular panels, `slots` counts continuous tabs between two slot walls that extend beyond at least one face. The subset `through` extends beyond both faces. Check insertion paths, retention and physical fit separately.

Resolve any `split:true` in `check` first. Free bodies and disconnected panels give `INVALID_GEOMETRY` when packing. The assistant sees visible parts only. The editor exports visible build parts by default. **Include hidden parts** applies only to the local export.

The default grid is 104 × 104. The layout places all copies, favors fewer boards and keeps components together when possible. It leaves at least one empty cell between pieces, including diagonals. Bounds may overlap in empty areas. Each part keeps its orientation. An oversized piece gets its own larger board. Packing leaves the model untouched. Choose **Export patterns** and select a piece to see its detailed pattern. Long color and component lists continue on extra pages in the file.

## Draw a lighthouse

1. Call `canvas_create({"requestId":"beacon-01","width":31,"height":31})`. For `processing`, wait `retryAfterMs` between calls to `canvas_result({"scope":"create","requestId":"beacon-01"})` until `ready`. To use an existing blank canvas, call `canvas_connect`.
2. Call `canvas_inspect({})`. Check that `state` is `active` and the target is `ready`. Verify the sample’s MARD codes with `canvas_palette`.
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

### 3. Undo the recolor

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

`undoRecolor(applied)` undoes the recolor only if it is still the latest edit. This preserves any strokes added after the recolor. For redo, use the `redoOperationId` from `canvas_inspect`. A `null` ID means the corresponding action is unavailable.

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
| `SETUP_REQUIRED` | Check the owner and permissions of the helper’s local directory. Only the current user should have read and write access |
| `NOT_CONNECTED`, `SESSION_ENDED` | No canvas is connected. [Connect to the target pattern](INSTALL.en.md#start-drawing) to resume drawing |
| `SESSION_ACTIVE`, `PROJECT_IN_USE` | Wait for the pending connection or check for another tab editing the same pattern |
| `DISCOVERY_UNAVAILABLE` | Local discovery ports are unavailable. Keep the editor open and retry the same connection later |
| `CREATED_NOT_BOUND` | Open the new pattern and call `canvas_connect` |
| `PAUSED`, `EDITOR_BUSY` | Wait for the user to resume, finish the current action, or clear the selection, then inspect again |
| `STALE_REVISION`, `PREVIEW_EXPIRED` | Read the canvas again, generate a fresh preview, and ask for approval again |
| `INVALID_INPUT`, `OUT_OF_BOUNDS` | Check `field` and the canvas bounds before retrying |
| `COLOR_NOT_ALLOWED` | Check codes and hex values across all pages of the destination `canvas_palette`. For an exact copy, enable missing colors in the editor first, then refresh the revision and palette |
| `COLLISION`, `INVALID_GEOMETRY` | Check occupied cells, tab and slot alignment, and connectivity within each panel |
| `OBJECT_LOCKED` | Check whether the object or its parent group is locked or hidden |
| `NOT_TOP`, `HISTORY_UNAVAILABLE` | Leave the drawing as it is and check which actions can be undone or redone |
| `RESULT_UNKNOWN`, `REQUEST_ID_CONFLICT` | Look up the original ID with `canvas_result` and check the canvas. Wait until the outcome is clear before retrying |
| `RATE_LIMITED`, `LIMIT_EXCEEDED` | Wait `retryAfterMs` or split an oversized drawing into smaller batches |
| `VERSION_MISMATCH` | Pause calls, check that the pattern is saved, and follow the [upgrade guide](INSTALL.en.md#check-for-updates-and-upgrade) |

Edits run in order. The editor keeps the latest 1,024 write receipts. Canvas creation is limited to 3 attempts per minute. Reaching this limit leaves the current canvas connected. When `update.status = "available"`, a compatible update is available and you can keep drawing.
