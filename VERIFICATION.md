# 幻彩拼豆画布 MCP 开发与测试

**简体中文** · [English](VERIFICATION.en.md)　|　[首页](README.md) · [安装指南](INSTALL.md) · [工具文档](TOOLS.md)

## 本地开发

使用 Node.js 22.16+ 和 npm，在仓库根目录运行以下命令。

```sh
npm ci
npm run check
```

`npm run check` 检查源码和 TypeScript 类型，构建开发版与单文件版，并运行两者的测试。将 `node dist/cli.mjs serve` 配为客户端的 stdio 启动命令即可调试开发版。

| 位置 | 职责 |
| --- | --- |
| `src/cli.mts`、`src/stdio.mts` | 本机命令、工具说明和 MCP 调用 |
| `src/protocol/` | `canvas.v2` 的工具参数、绘制指令、消息和加密通道 |
| `src/access.mts`、`src/discovery.mts`、`src/socket.mts`、`src/bridge.mts` | 自动连接、临时密钥交换和断开 |
| `src/creation.mts`、`src/rpc.mts`、`src/replies.mts` | 新建画布、请求调度和结果校验 |
| `src/updates.mts`、`src/updateMonitor.mts` | 版本筛选、兼容性检查和更新提示 |

## 验证改动

- `npm test` 检查工具发现、自动连接、请求去重、断开和更新提示。测试使用临时目录和模拟的发布信息。
- `npm run test:release` 在源码目录之外启动单文件助手，校验文件摘要和安装指南的链接，并用 `tools/list` 核对中英文工具表中的参数、2D 绘制示例和 3D 操作名称。
- 安装了 Codex CLI 时，运行下方命令。在临时配置中验证服务添加、工具发现、两个绘制 Skill 的安装与识别、更新提示、不兼容版本处理和服务移除。

```sh
CANVAS_CODEX_BIN="$(command -v codex)" npm run test:codex
```

本地联调时，如果 2D 和 3D 编辑器分别运行在两个地址，在 `serve` 后追加 `--origin http://localhost:3000 --origin-3d http://127.0.0.1:4178`。将示例地址换成浏览器中对应的实际地址。

在启用桌面绘制的站点上，分别测试[新建和续画](INSTALL.md#开始绘制)。用[六颗拼豆示例](TOOLS.md#预览换色与撤销)检查预览、取消、应用和撤销，并确认手动修改后旧预览失效。

## 版本兼容

`package.json` 中的 `canvasCompatibility` 会写入 [install.json](install.json)。`minimumHelperVersion` 是最低可用助手版本，`supportedProtocols` 列出网页接受的画布协议。助手版本、画布协议和单张图纸的修订号 `revision` 分别管理。

续画直连需要同时更新 2D、3D 编辑器和助手，最低助手版本为 `0.1.0-preview.16`。通信协议仍为 `canvas.v2`。只有 `canvas_create` 会启动浏览器，打开带 `v2.` 标记的新画布。

`canvas_connect` 在等待期间从 `127.0.0.1:38621–38625` 随机选择一个端口，遇到占用就换下一个。编辑器从 `/canvas/v2/discover` 获取连接参数，接入或超时后助手关闭发现端口。图纸经独立的加密 WebSocket 传输，端口由系统分配。`--port` 只指定首选通信端口，占用时自动改用随机端口。

| 变更 | 发布设置 | 旧助手的行为 |
| --- | --- | --- |
| 兼容更新 | 提升包版本，保留兼容范围 | 提示新版可用，继续绘制 |
| 提高最低版本 | 调整 `minimumHelperVersion` | 低于最低版本时提示升级并停止调用 |
| 迁移画布协议 | 过渡期在 `supportedProtocols` 中同时列出新旧协议，迁移完成后移除旧协议 | 当前协议不在列表时提示升级并停止调用 |

助手从 GitHub 最近的 30 条发布记录中筛选带匹配 ZIP 的版本，按 `X.Y.Z` 或 `X.Y.Z-preview.N` 排序。发现新版时读取对应标签下的 `install.json`。自动检查成功后等待 24 小时，失败后等待 1 小时，到期后在下次使用时检查。手动检查可跳过等待。网页连接时仍会核对实际协议。

## 构建安装包

1. 每次发布使用新的版本号，同步更新 `package.json` 和 `package-lock.json`，确认兼容范围覆盖当前助手和画布协议。
2. 运行 `npm run build:release`，核对 `dist/release/install.json` 的版本、文件名、兼容范围和 SHA-256。确认无误后运行 `npm run prepare:release` 更新仓库根目录的清单。
3. 再次运行 `npm run check`，检查 `dist/release/SHA256SUMS`。按以下相对路径打包，保留两个 Skill 的子目录。

```text
magic-perler-canvas-mcp-<版本>.mjs
install.json
INSTALL.md
INSTALL.en.md
red-bot.json
skills/draw-perler-pixel-art/SKILL.md
skills/design-3d-perler/SKILL.md
skills/design-3d-perler/references/cases.md
skills/design-3d-perler/references/characters.md
skills/design-3d-perler/references/layers.md
skills/design-3d-perler/references/panels.md
skills/design-3d-perler/references/structures.md
skills/design-3d-perler/references/support.md
SHA256SUMS
THIRD-PARTY-NOTICES.txt
```

附件命名为 `magic-perler-canvas-mcp-<版本>.zip`。GitHub Release 的标签使用清单中的 `tag`，发布类型与版本号保持一致。
