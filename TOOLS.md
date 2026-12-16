# 画布工具与绘制示例

**简体中文** · [English](TOOLS.en.md)　|　[首页](README.md) · [安装指南](INSTALL.md) · [开发与测试](VERIFICATION.md)

画布工具操作当前连接的图纸，能读到编辑器中尚未保存的修改。画布协议为 `canvas.v1`。通过 MCP 的 `tools/list` 获取工具说明和输入结构。

[工具一览](#工具一览) · [画一座灯塔](#画一座灯塔) · [绘制指令](#绘制指令) · [预览换色与撤销](#预览换色与撤销) · [错误处理](#错误处理)

## 工具一览

| 工具 | 必填参数 | 可选或按条件填写 | 用法与返回值 |
| --- | --- | --- | --- |
| `canvas_create` | `requestId` | `width`, `height` | 新建本地空白画布。宽高同时省略时为 50 × 50 格，指定时均为 1 到 300 的整数。返回 `processing` 或 `ready` |
| `canvas_inspect` | 无 | 无 | 传入 `{}`，获取状态、画布编号、修订号、尺寸、目标图层、操作限额和可撤销或重做的操作编号。暂停时只返回 `state: "paused"` |
| `canvas_palette` | `canvasId`, `expectedRevision` | `cursor`, `limit` | 从 `colors` 读取色号和色值。将 `nextCursor` 作为下一页的 `cursor`，直到返回 `null`。每页默认 64 色，最多 128 色 |
| `canvas_read` | `canvasId`, `expectedRevision`, `view`, `rect` | 无 | 读取矩形区域内的格子 `rows`、分色用量 `counts` 和总量 `total`。空格为 `null`，每次最多 4,096 格 |
| `canvas_render` | `canvasId`, `expectedRevision`, `view` | `rect`, `previewId` | 查看画布或指定预览，返回尺寸、拼豆总量和透明 PNG。每格对应一个像素，每边最多 1,024 像素，压缩后最多 1 MiB |
| `canvas_draw` | `canvasId`, `expectedRevision`, `requestId`, `mode`, `ops` | 无 | 用 `preview` 预览，或用 `apply` 直接绘制。返回 `previewed`、`applied` 或 `no_change` |
| `canvas_commit` | `canvasId`, `expectedRevision`, `requestId`, `previewId` | 无 | 应用有效预览，返回 `applied` 和 `operationId`。无需重发绘制指令 |
| `canvas_history` | `canvasId`, `expectedRevision`, `requestId`, `action`, `operationId` | 无 | 用 `undo` 撤销，或用 `redo` 重做。返回动作、操作编号和新的修订号 |
| `canvas_result` | `requestId` | `canvasId` 或 `scope` | 查询原请求的状态和结果。新建图纸传 `scope: "create"`，其余请求传 `canvasId`，两者选一 |

### 读写画布

- **画布与修订号**　从 `canvas_inspect` 取得 `canvasId` 和 `revision`，分别填入 `canvasId` 和 `expectedRevision`。每次修改成功后使用返回的新修订号。`canvasId` 只在本次连接中有效。
- **目标图层**　`view: "target"` 读取绘制目标。`targetState` 为 `pending` 时按空层读取，第一次实际改动才创建新层。`ready` 表示图层就绪，`blocked` 表示暂时无法绘制。`view: "composite"` 读取所有可见图层合成的拼豆。
- **区域与色号**　左上角为 `(0,0)`，`x` 向右、`y` 向下。`rect` 使用整数坐标和尺寸，例如 `{"x":0,"y":0,"width":3,"height":2}`。范围应在画布内。色号取自当前色板，区分大小写。
- **请求编号**　每次新建、预览或写入都使用唯一的 `requestId`，由 1 至 64 个英文字母、数字、下划线或连字符组成。查询结果或重试完全相同的请求时沿用原编号。
- **返回格式**　`structuredContent` 和文本块中的 JSON 内容相同。`canvas_render` 另附一个 `image/png` 图片块。失败时检查 `isError`、`code` 和可选的 `field`。

## 画一座灯塔

1. 用户要求新建且配对时已启用 `--allow-create`，调用 `canvas_create({"requestId":"beacon-01","width":31,"height":31})`。收到 `processing` 时，按 `retryAfterMs` 指定的间隔查询 `canvas_result({"scope":"create","requestId":"beacon-01"})`，直到 `ready`。续画已有图纸时，连接原图后直接从第 2 步开始。
2. 调用 `canvas_inspect({})`，确认 `state` 为 `active`，目标图层为 `ready` 或 `pending`。用 `canvas_palette` 核对示例中的 MARD 色号。
3. 选择[日落灯塔](examples/beacon.json)或[月夜灯塔](examples/moonlight.json)。将文件中的 `mode` 和 `ops` 与 `canvasId`、`expectedRevision`、新 `requestId` 一起传给 `canvas_draw`。
4. 两份示例默认先预览。用 `canvas_render` 传入 `view: "composite"`、原修订号和返回的 `previewId` 查看效果。用户确认后，以同一修订号、同一 `previewId` 和新请求编号调用 `canvas_commit`。需要直接绘制时，可在第 3 步选择 `mode: "apply"`。
5. 使用新修订号调用 `canvas_read` 核对用量。在 31 × 31 格的空白层上，两张示例各用 785 颗、12 色，轮廓相同，有 467 格的色号不同。

## 绘制指令

`canvas_draw` 按顺序在同一份草稿上执行 `ops`。以下示例需要至少 5 × 5 格的画布，色板中应有 `A1`、`A2` 和 `B1`。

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

| 指令 | 用途 |
| --- | --- |
| `grid` | 用等宽字符串逐行绘制。图例键为单个英文字母或数字，`.` 保留原格，`_` 擦除 |
| `cells` | 单独指定每个格子的坐标和色号 |
| `line` | 画直线，包含起点和终点 |
| `rect` | `fill: true` 填充矩形，`false` 只画边框 |
| `flood` | 在矩形内填充与起点同色、上下左右相连的区域 |
| `replace` | 将目标层指定矩形内的 `from` 色号改为 `to` |

除 `grid` 外，设置 `code: null` 或换色时设置 `to: null` 可擦除目标层的拼豆，露出下层。

每批最多 64 条指令，参数上限 256 KiB，累计最多处理 16,384 格。网格、矩形和区域填充按整个指定区域计数。任一指令无效时整批取消。大图可分区绘制，每个产生改动的批次可单独撤销。

`changedCells` 表示目标层实际改变的格数，`visibleChangedCells` 表示合成图改变的格数，`beadDelta` 表示拼豆总量的增减。`no_change` 表示没有改动，不创建图层或撤销记录。

## 预览换色与撤销

用一张新建的 3 × 2 空白画布演示。下列 JavaScript 示例中的 `call` 由 MCP 客户端提供，返回完整工具响应，遇到 `isError` 时抛出错误。`userApproves` 由客户端展示图片并等待用户明确确认。示例请求编号仅供单次演示。

### 1. 画六颗拼豆并查询用量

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

### 2. 预览换色，确认后应用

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

预览会影响 3 格。用户取消或没有确认时，原图保持不变。每次连接只保留最新预览，最长有效 120 秒。暂停、手动修改、切换目标或断开后，需要重新预览并确认。

### 3. 用户要求撤销时再调用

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

用户要求撤销时调用 `undoRecolor(applied)`。如果用户在换色后又画了一笔，函数会保留这笔修改。重做时使用 `canvas_inspect` 返回的 `redoOperationId`。对应编号为 `null` 时，没有可执行的助手操作。

| 阶段 | A1 | A2 | B1 | 总用量 |
| --- | ---: | ---: | ---: | ---: |
| 绘制后 | 3 | 2 | 1 | 6 |
| 预览期间读取原图 | 3 | 2 | 1 | 6 |
| 确认应用后 | 0 | 5 | 1 | 6 |
| 撤销后 | 3 | 2 | 1 | 6 |

用量为 0 的色号会从 `counts` 中省略。

## 错误处理

| 状态或错误 | 下一步 |
| --- | --- |
| `SETUP_REQUIRED`、`NOT_CONNECTED`、`SESSION_ENDED` | 核对[配对和连接](INSTALL.md#首次配对)，续画时重新连接原图 |
| `SESSION_ACTIVE`、`PROJECT_IN_USE` | 切换前结束原连接，或回到正在使用该图纸的标签页 |
| `CREATED_NOT_BOUND` | 新图纸已创建，打开它并手动连接 |
| `PAUSED`、`EDITOR_BUSY` | 等用户恢复绘制、结束手头的操作或收起选区，再读取状态 |
| `STALE_REVISION`、`PREVIEW_EXPIRED` | 重新读取画布，按最新内容生成预览并再次确认 |
| `INVALID_INPUT`、`OUT_OF_BOUNDS`、`COLOR_NOT_ALLOWED` | 检查 `field`、画布边界和当前色板，修正后再提交 |
| `NOT_TOP`、`HISTORY_UNAVAILABLE` | 保留当前编辑，重新查看可撤销或重做的操作 |
| `RESULT_UNKNOWN`、`REQUEST_ID_CONFLICT` | 用原编号查询 `canvas_result` 并核对画布，结果不明时暂停重试 |
| `RATE_LIMITED`、`LIMIT_EXCEEDED` | 按 `retryAfterMs` 等待，或将超出限额的绘制分批处理 |
| `VERSION_MISMATCH` | 暂停调用，确认保存后按[升级说明](INSTALL.md#检查与升级)处理 |

每秒最多 5 个新写入请求、2 次渲染，每分钟最多尝试新建 3 次。每次连接最多记录 1,024 个写入请求，达到上限后重新连接。若结果附带 `update.status = "available"`，向用户说明可用版本和发布页，当前调用可照常处理。
