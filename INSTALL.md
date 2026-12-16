# 安装幻彩拼豆画布 MCP

**简体中文** · [English](INSTALL.en.md)

## 让 AI 安装

```text
帮我安装幻彩拼豆画布 MCP，仓库在 https://github.com/sunlightcold/magic-perler-canvas-mcp
```

安装完成后，按下方“首次配对”的步骤连接画布。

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

重新加载客户端，确认 `perler_canvas` 已启动。首次配对前，`NOT_CONNECTED` 表示正在等待连接画布。

## 首次配对

保持客户端运行。在本机终端执行下面两条命令中的一条。`<站点来源>` 填写幻彩拼豆网站的协议、域名和必要的端口，去掉页面路径和末尾的斜杠。配对码有效期为 90 秒，只在网页中填写。

**直接新建图纸，也能续画已有图纸**

```sh
node "<助手文件>" pair --origin "<站点来源>" --allow-create
```

拿到配对码后，让 AI 新建一张图纸。在自动打开的网页里输入配对码，点击“配对并允许新建”。以后同一浏览器配置下可以直接从对话新建。默认尺寸为 50 × 50 格。想让新图纸打开英文版网页，在配对命令末尾加 `--locale en`。

**只续画已有图纸**

```sh
node "<助手文件>" pair --origin "<站点来源>"
```

打开目标图纸，在“桌面绘制”中点击“连接助手”，输入配对码。选择“在新图层绘制”会在第一笔时创建独立图层。选择“在当前层绘制”可以直接修改已有像素。

### 再次连接

- **连接已有图纸**　运行 `node "<助手文件>" attach`，在 90 秒内到目标图纸点击“连接助手”并选择图层。切换图纸前，先在原图纸中点击“停止接管”，等保存完成。
- **配对码过期**　重新运行原来的 `pair` 命令，使用新配对码。
- **连接失败**　确认桌面浏览器允许网页访问本地网络。网站需使用 HTTPS，本地开发也支持 `http://localhost` 或 `http://127.0.0.1`。浏览器需支持 Web Locks、Web Crypto、IndexedDB 和 BroadcastChannel。
- **更换站点或新建权限**　在网页点击“忘记此助手”，运行 `node "<助手文件>" forget`，再按新选项配对。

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

保存图纸并停止连接，在网页点击“忘记此助手”。运行 `node "<助手文件>" forget` 清除本机配对，再从客户端移除 `perler_canvas`，最后删除助手安装目录。Codex 的移除命令为 `codex mcp remove perler_canvas`。
