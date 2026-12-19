# 安装幻彩拼豆画布 MCP

**简体中文** · [English](INSTALL.en.md)

## 让 AI 安装

已有图纸？在「画布助手」点「复制给 AI」，把指令和绘制要求一起发给 AI。也可以单独安装。

```text
帮我安装幻彩拼豆画布 MCP，仓库在 https://github.com/sunlightcold/magic-perler-canvas-mcp
```

## 连接指定画布

从「画布助手」复制的指令带有当前标签页的画布编号。

1. 在当前客户端检查 `perler_canvas`。如果尚未配置，请先[安装](INSTALL.md#手动安装)。已配置但工具未加载时，保留编辑器标签页并重新加载客户端。
2. 确认 `canvas_connect` 接受 `editorRef`。连接 3D 编辑器时，确认 `canvas_draw_3d` 支持 `model`。缺少相应功能时请[升级](INSTALL.md#检查与升级)。
3. 将 `#` 后的 12 位字符作为 `editorRef` 传给 `canvas_connect`。连接 3D 时同时传 `kind: "3d"`。用 `canvas_inspect` 确认连接。编号失效时，从原图纸重新复制指令。

从本机 3D 编辑器复制的指令会带上 `--origin-3d` 和本机地址。将这两个参数追加到本次 `serve` 命令后，保持主机名和端口与原标签页一致。使用官网时省略这两个参数。

## 验证自动建模

在客户端的工具列表查找 `canvas_model_3d`。若缺失，请升级并重新加载 MCP。支持本地 stdio 的客户端可直接调用，无需 Python、浏览器插件或额外技能。

可让 AI 在空白 3D 工程试画安装包里的 `red-bot.json`。把示例的 `name` 和 `forms` 与当前 `canvasId`、`expectedRevision`、新 `requestId` 一起传给 `canvas_model_3d`。工具只接收 JSON 参数，不能传文件路径。预期为 3,836 颗豆、14 张层板和 8 枚榫销。检查预览后用新请求编号调用 `canvas_commit`。

## 手动安装

需要 Node.js 22.16+ 和支持本地 stdio MCP 的客户端。用 `node -p "process.execPath"` 查看 Node.js 的绝对路径。

1. 从 [GitHub Releases](https://github.com/sunlightcold/magic-perler-canvas-mcp/releases) 下载 `magic-perler-canvas-mcp-<版本>.zip`。如果还没有安装包，可在仓库根目录依次运行 `npm ci` 和 `npm run build:release`，使用 `dist/release/` 中的文件。
2. 将安装文件放在固定目录，例如 `~/.local/share/magic-perler-canvas-mcp/<版本>/`。
3. 在 [install.json](install.json) 中找到 `asset` 指定的 `.mjs` 文件。运行以下命令，确认结果与清单中的 `sha256` 一致。

```sh
node -e "const fs=require('node:fs'); console.log(require('node:crypto').createHash('sha256').update(fs.readFileSync(process.argv[1])).digest('hex'))" "<助手文件>"
```

## 添加到客户端

以下命令中的 `<Node路径>` 和 `<助手文件>` 都要换成绝对路径。选择你使用的客户端。如果已有 `perler_canvas`，按下方升级步骤更新原配置。

### Codex

```sh
codex mcp add perler_canvas -- "<Node路径>" "<助手文件>" serve
codex mcp get perler_canvas
```

也可以直接编辑 [Codex 的 MCP 配置](https://developers.openai.com/codex/mcp/)，两种方式选一种即可。

```toml
[mcp_servers.perler_canvas]
command = "/absolute/path/to/node"
args = ["/absolute/path/to/verified-file.mjs", "serve"]
```

### Claude Code

按 [Claude Code 的 stdio 配置说明](https://code.claude.com/docs/en/mcp) 添加服务。`--scope user` 让当前用户在各项目中都能使用它。

```sh
claude mcp add --transport stdio --scope user perler_canvas -- "<Node路径>" "<助手文件>" serve
```

### 确认安装

在客户端确认 `perler_canvas` 已启动，且 `canvas_connect` 接受 `editorRef`。必要时重新加载客户端。

## 开始绘制

2D 和 3D 编辑器共用 `perler_canvas`。在支持 3D 的站点，可以直接说“新建一个 3D 工程，做一只带底座的小猫”。

- **新建**　说“用 31×31 的画布画一座灯塔”。助手在默认浏览器打开空白图纸。首次连接时，浏览器可能会询问是否允许访问本地网络。
- **续画**　在默认浏览器打开图纸，直接说“用幻彩拼豆画布 MCP 给当前画布加一轮月亮”。打开多张图纸时，助手选用最近操作的编辑器。
- **指定某张图**　从「画布助手」复制指令。关闭或刷新页面后需重新复制。
- **暂停或停止**　使用画布上的悬浮按钮。停止后本次连接结束，已画的内容保留。

连接后，AI 可以新建或切换像素图层，直接绘制，也可以撤销和重做当前图纸里的操作，包括你刚画的一笔。

## 检查与升级

助手使用时会自动检查更新，检查成功后 24 小时内不再重复查询。也可以手动检查。

```sh
node "<助手文件>" check-update
```

有兼容更新时可以继续绘制。遇到 `VERSION_MISMATCH` 时，请先保存图纸，再升级助手。

1. 断开画布连接，按上方安装步骤核对新文件，放入新目录。
2. 在 `perler_canvas` 配置中替换助手文件路径，重启客户端。
3. 刷新已保存的图纸，重新连接。待确认的修改需要重新预览。

如需关闭联网检查，在客户端的 `serve` 参数和本机命令后都加上 `--offline`，或设置 `MAGIC_PERLER_MCP_OFFLINE=1`。

## 卸载

停止绘制，从客户端移除 `perler_canvas` 后删除安装目录。Codex 使用 `codex mcp remove perler_canvas`。
