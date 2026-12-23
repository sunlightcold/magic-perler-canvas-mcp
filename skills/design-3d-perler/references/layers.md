# 分层建模与布销

`canvas_model_3d` 只生成预览。它沿深度把形体切成 XZ 层板，再沿 Y 轴穿销。若靠底板开槽、侧壁咬合来固定，改用手工板片。

## 先安排体积和连接

- `forms` 按顺序覆盖。用 `box`、`ellipsoid` 或竖直的 `cylinder` 搭主体，再用 `pattern` 补图案。原点在左前下，X 向右、Y 向后、Z 向上。`pattern.rows` 从顶行写起，`depth` 向后延伸。`.` 保留原格，图例值 `erase` 才挖空。
- 独立部位用 `part` 命名。五官、衣纹省略 `part`，让它们留在原板。需要圆角时只给外轮廓的盒体或图案加 `round:true`。上色用色号或 `#RRGGBB`，后者会匹配当前色板，检查 `mergedColors` 是否吞掉色差。
- 相邻层留至少 3×4 或 4×3 的实心重叠区，沿 Y 轴至少一端畅通。用 `pinFreeZones` 保护表情和细纹。例如 `[{"x":-6,"z":18,"width":13,"height":9}]` 从局部 XZ 左下角起，覆盖所有深度。避让后无处穿销，优先拓宽头发或外轮廓的重叠区。

## 根据预览决定怎么改

| 看到的结果 | 下一步 |
| --- | --- |
| 正、右、背色彩图出现露销 | 按 `plan.views` 定位，在拼豆渲染图上核对孔向。局部销坐标加 `model.offset` 得到世界坐标 |
| `singleAnchor` 或 `criticalPins` | 检查是否能绕一根销转动、拔掉一根销就分离。加宽重叠区，给第二根销留空间 |
| `criticalSheets` | 按层板编号找到唯一跨缝的板。在另一深度加一张跨缝板，让同板跨缝区域共用一个 `part` |
| `plan.support.margin` 非正或为空 | 底层接触面不足。朝偏载一侧扩大实际着地范围，再比较余量。正值只表示等重静态估算的重心投影在支撑面内 |
| 需要省豆 | 在请求顶层加 `hollow:true`，比较 `plan.material.solid`、`removed` 和最终 `plan.beads`。复查支撑和薄弱接头，保留结构更可靠的方案 |

按 `plan.sections` 对照部位，用 `plan.joints` 的 `sheets` 和 `from` 核对每根销的穿入顺序。几何失败时按 `hint` 和 `at` 调整局部，换新请求编号再预览。
