---
name: design-3d-perler
description: 用幻彩拼豆画布 MCP 搭建、修改或评审 3D 拼豆。用于 Q 版人物、Fufu 坐姿、器物造型、按零件格纸和爆炸图还原、榫槽装配和图纸核对。平面图纸上的立体光影仍属二维绘制。
---

# 设计能分片熨烫、装配的立体拼豆

## 确认目标

仅评审时不写画布。已有图片或模型数据足够时直接分析。对比作品时统一尺度和视角，说明可见差异与缺失视角。

- 新建用 `canvas_create`，传 `kind:"3d"` 和新 `requestId`，省略宽高。返回 `processing` 时按 `retryAfterMs` 用原编号和 `scope:"create"` 查询 `canvas_result`。
- 续画用 `canvas_connect`，传 `kind:"3d"`。指定画布时保留 `editorRef`，失效就停。仅在复制的指令带有 `browserAccess` 时原样传入。按建议间隔轮询 `canvas_inspect`，最长等到 `expiresInMs`。仅在收到 `browserPermission` 或看到浏览器请求许可时提醒用户一次。
- 用 `canvas_inspect` 确认 `state:"active"` 和 `kind:"3d"`。读写使用这张画布的 `canvasId`，用最新 `revision` 作 `expectedRevision`，每次新操作换 `requestId`。

用 `canvas_draw_3d` 时，要求先看就用 `mode:"preview"`，直接画用 `mode:"apply"`。分批时先主体、再支撑和装饰，每批包含互相依赖的改动，等回执再继续。进度由编辑器显示。

## 按任务选择做法

新建或复原时先按[造型与参考图](references/structures.md)核对结构和尺寸。起稿前从[案例表](references/cases.md)选最相近的结构，借鉴连接、遮挡与留空。人物另读[人物与 Fufu 坐姿](references/characters.md)，分开量主体与含底座的宽、深、高。局部修改先看原模型的斜视图和目标面。读取多页数据时按 `nextCursor` 继续，直到覆盖目标。

- **局部改色或擦除**。先看目标面，用 `canvas_read_3d` 的 `objects` 视图定位零件、父组、锁定状态和孔轴，按 `cells` 的 `id` 核实世界坐标与原色。在 `canvas_draw_3d` 的 `cells` 操作中，只把目标格放入 `points`。换色传 `action:"paint"` 和当前色板的 `code`，核对范围、孔向和同色邻格。擦除用 `action:"erase"`，省略色号，另查结构。
- **按图复原**。把格纸逐片对应到爆炸图，先对用量，再按板片拼装。区分已核实的格子和推定的装配位置。缺少关键零件时说明缺口，别用成品轮廓补成实心层。
- **新建或重做造型**。先画出正面、侧面和俯视轮廓，确定厚度、落地点和承重件，再分配板片朝向。正脸优先让圆孔朝观众。检查去掉底座和装饰后，主体侧面能否看出姿势和体积。
- **自动分层与布销**。实体、浮雕或需要比较空心化用量时，读[分层建模](references/layers.md)，用 `canvas_model_3d` 生成预览。
- **自定零件与接缝**。按原图纸还原、指定榫槽、穿插多方向板片或需要分批搭建时，读[板片与榫槽](references/panels.md)，用 `canvas_draw_3d` 的 `panel`。分组只管理对象，实际固定要靠接头。

## 验收本次改动

1. **看造型**。完整建模用 `canvas_render_3d` 核对同一修订号或同一 `previewId` 的五视图。正面 `front` 看表情和孔向，右侧 `right` 看厚度与姿态，俯视 `top` 看支撑和插入通路，背面 `back` 查露销，斜视 `iso` 看遮挡。复用已有视图，只补缺失的角度。若主特征消失或侧面像直板，先改轮廓与前后层次。局部修改复查受影响的视角。
2. **查结构**。新建或改结构后用 `canvas_read_3d` 读 `check`，检查待拆片、孤立片和细桥。沿 `joints` 追到主体，再沿接缝试拆。复原时保留原片的细齿并标明弱点。实物松紧、熨烫收缩和承重留待试拼。
3. **核图纸**。要制作或统计用量时，读完 `canvas_read_3d` 的 `boards`，每张默认 104×104，零件之间留一格。用 `id` 对照可见零件，每个副本恰好出现一次。逐页累加 `counts` 与 `cells` 核对。单片超限时独占加大图，如需标准板，先设计错缝与跨接件再分段。按 `parent` 归组，从子组件到上级列出部位、页码和零件 `label`。插入方向要有接缝依据，标明推定部分。

预览的回读、渲染和 `canvas_commit` 都带同一 `previewId` 与原修订号。要求先看就等用户同意，提交另用新请求编号。暂停或断开就停笔。预览或修订号过期时重读再规划。结果不明用原 `canvasId` 和 `requestId` 查 `canvas_result`。撤回指定批次用 `canvas_history` 并传该批 `operationId`。
