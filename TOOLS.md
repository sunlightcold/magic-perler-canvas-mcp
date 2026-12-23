# 画布工具与绘制示例

**简体中文** · [English](TOOLS.en.md)　|　[首页](README.md) · [安装指南](INSTALL.md) · [开发与测试](VERIFICATION.md)

画布工具操作当前连接的图纸，能读到编辑器中尚未保存的修改。画布协议为 `canvas.v2`。通过 MCP 的 `tools/list` 获取工具说明和输入结构。

[工具一览](#工具一览) · [3D 绘制](#直接绘制-3d-拼豆) · [画一座灯塔](#画一座灯塔) · [绘制指令](#绘制指令) · [预览换色与撤销](#预览换色与撤销) · [错误处理](#错误处理)

## 工具一览

首次连接、助手重启或上次连接已超过 30 分钟时，在原编辑器点开「AI」，90 秒内发起连接。使用多个浏览器或个人资料时，请从目标图纸复制指令。

只在 `canvas_inspect` 返回 `browserPermission` 或浏览器确实请求同意时，由 AI 在对话中提醒一次。等待、超时和重连都不能证明缺少权限。

| 工具 | 必填参数 | 可选或按条件填写 | 用法与返回值 |
| --- | --- | --- | --- |
| `canvas_connect` | 无 | `editorRef`, `kind`, `browserAccess` | 默认 2D，3D 传 `kind: "3d"`。未指定编号时，在同一浏览器配置内选择最近操作的同类编辑器。复制的指令中，将 `#` 后的 12 位小写十六进制字符传入 `editorRef`，仅在带有 `browserAccess` 时原样传入。目标关闭或刷新后停止，不省略标识重试。收到 `processing` 后按 `retryAfterMs` 间隔查询 `canvas_inspect`，仅在 `connecting` 时继续轮询，最长 `expiresInMs`。 |
| `canvas_create` | `requestId` | `width`, `height`, `kind` | 新建本地空白画布，已连接时自动切换到新画布。3D 传 `kind: "3d"` 并省略尺寸。2D 宽高同时省略时为 50 × 50 格，指定时均为 1 到 300 的整数。返回 `processing` 或 `ready` |
| `canvas_inspect` | 无 | 无 | 传入 `{}`，获取状态、画布编号、修订号、尺寸、目标图层、操作限额和可撤销或重做的操作编号。暂停时只返回 `state: "paused"` |
| `canvas_palette` | `canvasId`, `expectedRevision` | `cursor`, `limit` | 从 `colors` 读取色号和色值。将 `nextCursor` 作为下一页的 `cursor`，直到返回 `null`。每页默认 64 色，最多 128 色 |
| `canvas_read` | `canvasId`, `expectedRevision`, `view`, `rect` | 无 | 读取矩形区域内的格子 `rows`、分色用量 `counts` 和总量 `total`。空格为 `null`，每次最多 4,096 格 |
| `canvas_render` | `canvasId`, `expectedRevision`, `view` | `rect`, `previewId` | 查看画布或指定预览，返回尺寸、拼豆总量和透明 PNG。每格对应一个像素，每边最多 1,024 像素，压缩后最多 1 MiB |
| `canvas_layer` | `canvasId`, `expectedRevision`, `requestId`, `action` | `index`, `name` | 创建、选择或编辑像素图层，返回修订号和最新图层列表 |
| `canvas_draw` | `canvasId`, `expectedRevision`, `requestId`, `mode`, `ops` | `newLayer` | 默认在当前层绘制。设 `newLayer: true` 把建层和绘制合为一步。用 `apply` 直接绘制，用户要求预览时用 `preview` |
| `canvas_read_3d` | `canvasId`, `expectedRevision`, `view` | `cursor`, `limit`, `previewId` | 分页读取 `objects`、`cells`、`check`、`joints`，默认 256 项，最多 1,024 项。`boards` 每次返回一张图纸 |
| `canvas_render_3d` | `canvasId`, `expectedRevision`, `view` | `previewId` | 模型 PNG，支持 `iso`、`front`、`right`、`back` 和 `top` 视图 |
| `canvas_model_3d` | `canvasId`, `expectedRevision`, `requestId`, `name`, `forms` | `placement`, `hollow`, `pinFreeZones` | 分件、布销和减料，返回装配方案、等轴图及正侧背色彩图，确认后使用 canvas_commit |
| `canvas_draw_3d` | `canvasId`, `expectedRevision`, `requestId`, `mode`, `ops` | `model` | 新模型自动居中、命名和分组。直接绘制用 `apply`，试画用 `preview` |
| `canvas_commit` | `canvasId`, `expectedRevision`, `requestId`, `previewId` | 无 | 应用有效预览，返回 `applied` 和 `operationId`。无需重发绘制指令 |
| `canvas_history` | `canvasId`, `expectedRevision`, `requestId`, `action` | `operationId` | `undo` 或 `redo` 操作当前图纸的历史记录。指定编号时仅在栈顶匹配时执行 |
| `canvas_result` | `requestId` | `canvasId` 或 `scope` | 查询原请求的状态和结果。新建图纸传 `scope: "create"`，其余请求传 `canvasId`，两者选一 |

### 读写画布

支持进度显示的编辑器会在本地逐步显示较大的二维绘制或三维新增批次。数字只统计本次写入的格子。预览保持画布原样，写入完成后整批进入撤销历史。无需额外调用工具查询绘制进度。

- **画布与修订号**　从 `canvas_inspect` 取得 `canvasId` 和 `revision`，分别填入 `canvasId` 和 `expectedRevision`。每次修改成功后使用返回的新修订号。`canvasId` 只在本次连接中有效。
- **目标图层**　`canvas_inspect.layers` 按从下到上的顺序列出像素层。索引从 0 开始，`active` 标识当前层。用 `view: "target"` 读取当前层，用 `view: "composite"` 读取可见拼豆。
- **切层**　`canvas_layer` 的 `create` 在顶部新建并选中空白层，可指定 `name`。用 `select` 和 `index` 切层。其余操作默认作用于当前层，也可指定索引。操作完成后使用最新的图层列表和修订号。
- **图层操作**　支持 `duplicate`、`rename`（需要 `name`）、`moveUp`、`moveDown`、`mergeDown`、`hide`、`show`、`lock`、`unlock`、`clear` 和 `remove`。目标被锁定或隐藏时，先解锁、显示或新建像素层。切换图层保持连接，不计入撤销历史。
- **撤销与重做**　省略操作编号会操作编辑器栈顶，包括用户手绘。需要撤销某一笔时传入对应的 `operationId`，避免撤销后续修改。
- **区域与色号**　左上角为 `(0,0)`，`x` 向右、`y` 向下。`rect` 使用整数坐标和尺寸，例如 `{"x":0,"y":0,"width":3,"height":2}`。范围应在画布内。色号取自当前色板，区分大小写。
- **请求编号**　每次新建、预览或写入都使用唯一的 `requestId`，由 1 至 64 个英文字母、数字、下划线或连字符组成。查询结果或重试完全相同的请求时沿用原编号。
- **返回格式**　`structuredContent` 和文本块中的 JSON 内容相同。`canvas_render` 和 `canvas_render_3d` 另附一个 `image/png` 图片块。失败时检查 `isError`、`code` 和可选的 `field`。

## 直接绘制 3D 拼豆

### 自动分层建模

可选的 `pinFreeZones` 最多指定 16 个禁止布销的矩形，例如 `[{"x":-4,"z":12,"width":9,"height":6}]`。从模型局部 XZ 左下角开始，宽高按格数计算，覆盖所有深度。两格销孔均会避让，剩余位置必须能连通各片。

人物、摆件和浮雕优先试用 `canvas_model_3d`。接入 3D 编辑器后用 `canvas_inspect` 取得当前编号与修订号。示例中需替换这两个值。

```json
{
  "canvasId":"current", "expectedRevision":1, "requestId":"trial1", "name":"星糖",
  "hollow":true,
  "forms":[
    {"kind":"box","part":"糖果","round":true,"origin":[0,0,0],"size":[13,7,11],"color":"#E86C31"},
    {"kind":"pattern","origin":[4,0,4],"rows":["aabaa","abbba","aabaa"],"legend":{"a":"#E86C31","b":"#FFED80"}}
  ]
}
```

1. 先定形体，再加图案和凸起。按数组顺序覆盖本次设计的格子。`box`、`ellipsoid` 和竖直 `cylinder` 的 `origin` 是包围盒左前下角，`size` 为宽、深、高。X 向右，Y 向后，Z 向上。默认整体居中落地，`placement:"world"` 保留坐标。
2. `pattern` 使用正面等宽像素行，**最上行写在前面**，`depth` 沿 Y 延伸，默认 1。点号跳过。颜色可选当前色号或 `#RRGGBB`，后者按 Oklab 距离匹配不透明豆。`erase` 仅挖去本次设计的格子。工具不读取图片文件，不删除已有作品。
3. 用形体的 `part` 标记部位，限 56 个字符。未标记的上色保留原归属。助手按部位和 XZ 连通区域拆片，必要时尝试保留共用连接板。相邻层留出至少 3×4 或 4×3 的实心重叠区，给双格榫销留出从正面或背面插入的通路。
4. `round:true` 会给盒体倒圆角，或修剪轮廓图案上依附于实心区的单颗尖角。精细花纹另画。顶层 `hollow:true` 尝试挖去内部拼豆，保留外表、槽边和必要支撑。两项默认关闭。
5. 先核对试画和下表，再用原修订号、新请求编号和 `previewId` 调用 `canvas_commit`。用户要求先看时等确认。一次撤销可移除整件。完整示例见[赤豆号](examples/red-bot.json)。

| 预览中的 `plan` | 检查方法 |
| --- | --- |
| `material`、`beads`、`counts` | 实心用量 `solid` 减去节省的 `removed` 等于最终用量 `beads`，含榫销。按色号备料看 `counts`，颜色合并看 `mergedColors` |
| `sections`、`joints` | 部位对应的层板编号、每根销穿过的层板和插入方向 `from`。层板和销分别从 1 编号。榫销位置加 `model.offset` 得到世界坐标 |
| `views` | 色彩图从左到右依次为正面、右侧、背面。每个方向统计可见格、色数、可见销格 `pinBeads` 和销编号 `exposedPins`。色彩图只显示本次模型。用 `canvas_render_3d` 和同一 `previewId` 核对场景及俯视图 |
| `singleAnchor`、`criticalPins` | 前者列出只穿一根销的层板，后者列出拔掉后整件会分离的销。优先加宽重叠区 |
| `criticalSheets` | 列出失效后其他层板会分成多组的板号，从 1 开始。可在另一深度增加跨越相同部位的支撑板 |
| `support` | `center` 为模型局部 XY 重心投影，`contacts` 为最底层豆数，`margin` 为到支撑凸包各边所在直线的最小有向距离，单位为豆距。正值在内，零在边界，负值在外，底部无法围成面时为 `null` |
| `centerInsideBase` | 假设每颗豆等重，检查重心投影是否在底层豆心的凸包内。另查与已有模型的干涉，熨烫收缩和插拔松紧需要试拼 |

最多 64 个形体、62 个输入颜色、64 个零件（含销）。形体包围盒格数之和、拆件矩形格数之和各不超过 16,384。遇到几何错误按 `hint` 和设计坐标 `at` 修改，换新请求编号重试。等轴渲染不可用时检查 `renderError`。

### 自定义板件、空心外壳和已有作品编辑

用 `canvas_create({"kind":"3d","requestId":"start-3d"})` 开空白工程，等到 `ready`。续画用 `canvas_connect({"kind":"3d"})`，指定标签页时加上 `editorRef`。省略 `kind` 默认进入 2D。切换后用 `canvas_inspect` 读取新画布的 `canvasId` 和 `revision`，从 `canvas_palette` 选色。

新模型在 `ops` 同级传 `model: {"name":"小猫"}`，每片用一个 `panel`。编辑器按实际占格将整件作品放在 50 × 50 网格中央，底部落在 Z=0。多片自动归到同名组件下，零件按孔向和位置命名。可用 `partNames` 指定部位，例如 `model: {"name":"小猫","partNames":["猫脸","尾巴",null]}`。名称按零件顺序填写，每项最多 64 个字符，`null` 自动命名。

分批绘制或整理已有零件时，先用 `canvas_read_3d` 读取 `objects`，再传 `model` 和单个 `group` 操作，`ids` 只列本次要整理的平面零件。名称与 `ids` 顺序一致。保留原位用 `model.placement: "world"`。省略 `model` 时按世界坐标编辑。回执中的 `model` 返回组件编号 `groupId`、零件编号 `ids`、名称 `partNames` 和平移量 `offset`。一次撤销还原整批。

先确定作品正面。每张能独立熨烫的连通片用一个 `panel`，圆孔垂直于该片。坐标 `[x,y,z]` 为 −127 到 127 的整数，Z 向上。列和行沿平面两轴正向递增。

| 零件 | `plane` | 列、行方向 | 孔向 |
| --- | --- | --- | --- |
| 正面、背面 | `xz` | X 向右，Z 从底往上 | Y |
| 侧板 | `yz` | Y，Z 从底往上 | X |
| 顶板、底板 | `xy` | X，Y | Z |

1. 在 `canvas_draw_3d` 传入 `canvasId`、`expectedRevision`、新 `requestId` 和 `mode: "apply"`。一片带槽的前板可以写成 `ops: [{"kind":"panel","origin":[0,0,0],"plane":"xz","rows":["aa...aa","aaaaaaa","aaaaaaa"],"legend":{"a":"A1"}}]`。各行等宽，字母或数字映射到色号，`.` 留空。每片只有一层，按上下左右连通。重叠或断开的片会使整批取消。
2. 榫头和槽口沿接缝互补，每格只归一片。给插脚和横销留出插入路径。分批绘制，每批实时显示且可单独撤销。需要试画时传 `mode: "preview"`，用 `previewId` 回读、渲染或提交。
3. 用 `canvas_render_3d` 从正、右、顶视图看各面圆孔。用 `canvas_read_3d` 的 `objects` 核对零件编号与世界孔向，`cells` 核对接缝占格。`check` 提示待拆件、孤立、薄弱和单颗区域。另行检查装配顺序和实际熨烫公差。在编辑器内保存工程。

自由绘制用 `cells`、`line`、`box`，默认只在空位添加，`axis` 默认 `z`。`paint` 只改已有拼豆，`erase` 擦除且省略色号。`grid` 可沿剩余正轴延伸 `depth` 层，`.` 跳过，`_` 擦除。对象操作有 `move`、`rotate`（每转 90°）、`hollow`、`split`、`group` 和 `ungroup`。拆件只分离平面，榫槽需要自行设计。

### 图纸和接缝

要把一件作品分成多个组件，在 `model` 内按零件顺序填 `partGroups`，例如 `["左翼","右翼","左翼","右翼",null]`。同名多片成为一个子组件，单片和 `null` 直接归总装。分层建模时用 `part` 指明部位，助手会把多部位模型的层板与榫销分组。用 `objects` 的 `parent` 对照分组。

以下两种读取都接受当前修订号，也可以加上 `previewId` 检查尚未应用的方案。把 `nextCursor` 作为下次的 `cursor`，直到返回 `null`。

| 读取视图 `view` | 返回内容 |
| --- | --- |
| `joints` | 每项的 `a`、`b` 是接触零件的临时编号。`faces` 为相邻格共用的面数。`kind` 区分平行贴面 `parallel`、共面接边 `edge`、交叉板 `cross` 和含自由体的接触 `contact` |
| `boards` | `total` 为图纸排版张数，`items` 每次最多一张。`number` 从 1 开始，`side` 为格数，`beads` 和 `counts` 为本张用量。`parts` 列出 `id`、`parent`、`label`、`beads`、左上角 `x,y`、尺寸 `width,height` 和编号起始列 `labelX`。坐标从 0 开始 |

交叉板的 `slots` 统计两侧有槽壁、榫片至少伸向一侧的连续榫段，`through` 只计伸向两侧的部分。还需核对插入路径、防脱和实际松紧。

先用 `check` 找出 `split:true` 的零件。自由体或断开的片区须先拆件，否则图纸排版返回 `INVALID_GEOMETRY`。助手只读取可见零件。编辑器默认导出可见制作件，勾选「包含隐藏零件」只改变本地导出范围。

默认 104 × 104，每份单独排入，优先省页，再减少组件跨页。相邻零件四周和对角至少留一格，外框可以在空白处交叠。零件保留原方向，单片超限时独占一张加大图。图纸排版不会移动场景里的零件。选择「导出图纸」查看图纸，点击零件查看详图。材料表和组件索引过长时在文件内续页。

## 画一座灯塔

1. 用 `canvas_create({"requestId":"beacon-01","width":31,"height":31})` 新建图纸。收到 `processing` 时，按 `retryAfterMs` 指定的间隔查询 `canvas_result({"scope":"create","requestId":"beacon-01"})`，直到 `ready`。已有空白图纸时，用 `canvas_connect` 连接。
2. 调用 `canvas_inspect({})`，确认 `state` 为 `active`，目标图层为 `ready`。用 `canvas_palette` 核对示例中的 MARD 色号。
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

### 3. 撤销换色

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

`undoRecolor(applied)` 只在换色仍是最近一次操作时执行撤销。换色后新增的笔画会保留。重做时使用 `canvas_inspect` 返回的 `redoOperationId`。编号为 `null` 时，对应操作不可用。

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
| `SETUP_REQUIRED` | 检查助手本地目录的所有者和权限，确保只有当前用户可以读写 |
| `NOT_CONNECTED`、`SESSION_ENDED` | 当前没有活动连接。按[连接方式](INSTALL.md#开始绘制)打开目标图纸 |
| `SESSION_ACTIVE`、`PROJECT_IN_USE` | 等正在进行的连接结束，或检查是否有其他标签页打开同一张图纸 |
| `DISCOVERY_UNAVAILABLE` | 本机发现端口均不可用。保留原画布，稍后重试同一连接请求 |
| `CREATED_NOT_BOUND` | 新图纸已创建，打开它并调用 `canvas_connect` |
| `PAUSED`、`EDITOR_BUSY` | 等用户恢复绘制、结束手头的操作或收起选区，再读取状态 |
| `STALE_REVISION`、`PREVIEW_EXPIRED` | 重新读取画布，按最新内容生成预览并再次确认 |
| `INVALID_INPUT`、`OUT_OF_BOUNDS` | 检查 `field` 和画布边界，修正后再提交 |
| `COLOR_NOT_ALLOWED` | 用 `canvas_palette` 逐页核对目标图纸的色号和色值。精确复原缺色时，先在编辑器启用所需颜色，再重读修订号和色板 |
| `COLLISION`、`INVALID_GEOMETRY` | 核对零件占格、榫槽位置和每片的连通性 |
| `OBJECT_LOCKED` | 检查目标对象或父组是否被锁定或隐藏 |
| `NOT_TOP`、`HISTORY_UNAVAILABLE` | 保留当前编辑，重新查看可撤销或重做的操作 |
| `RESULT_UNKNOWN`、`REQUEST_ID_CONFLICT` | 用原编号查询 `canvas_result` 并核对画布，结果不明时暂停重试 |
| `RATE_LIMITED`、`LIMIT_EXCEEDED` | 按 `retryAfterMs` 等待，或将超出限额的绘制分批处理 |
| `VERSION_MISMATCH` | 暂停调用，确认保存后按[升级说明](INSTALL.md#检查与升级)处理 |

编辑按顺序执行，保留最近 1,024 次写入的回执。新建画布每分钟最多尝试 3 次。超出次数时，当前画布仍可继续编辑。`update.status = "available"` 表示有兼容的更新，可以继续绘制。
