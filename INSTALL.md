# 安装幻彩拼豆画布 MCP

**简体中文** · [English](INSTALL.en.md)

## 让 AI 安装

已有图纸？在「画布助手」点「复制给 AI」，把指令和绘制要求一起发给 AI。也可以单独安装。

```text
请按 https://github.com/sunlightcold/magic-perler-canvas-mcp/blob/main/INSTALL.md 为当前客户端安装幻彩拼豆画布 MCP 和 2D、3D 绘制 Skill，画图时使用对应的 Skill。
```

只要求安装时，验证工具和 Skill 后就停止。连接时，仅当 `canvas_inspect` 返回 `browserPermission`，或确实看到浏览器要求用户同意时，AI 才在对话中提醒一次。已获授权、正常重连或等待加载时无需提醒。

## 安装与使用绘制 Skill

只配置当前客户端。单独安装时装好两个 Skill。从画布复制的指令会指定其中一个。即使已有 `perler_canvas`，也要检查指定的 Skill。

| 任务 | Skill 文件 | Codex 调用方式 |
| --- | --- | --- |
| 2D 像素画、参考图重绘、换色 | [draw-perler-pixel-art](skills/draw-perler-pixel-art/SKILL.md) | `$draw-perler-pixel-art` |
| 3D 建模、分件、装配 | [design-3d-perler](skills/design-3d-perler/SKILL.md) | `$design-3d-perler` |

`$` 是 Codex 的调用前缀。其他客户端按名称加载，安装目录名不带 `$`。

1. 按[手动安装](INSTALL.md#手动安装)取得安装包。按 [install.json](install.json) 的 `skills` 清单，用下方命令逐个校验 `SKILL.md` 和 `references` 中的文件。每个 `path` 的 SHA-256 都应与对应的 `sha256` 一致。旧包缺少清单或文件时，取新版包或从源码构建。
2. 把所需的 `skills/<名称>/` 整个复制到当前客户端的技能目录，保留子目录。所有文件的校验值都相同才跳过。更新时只替换能确认来自旧版且未改动的文件，保留用户自定义内容。
3. 在客户端的技能列表确认名称和启用状态。绘制前加载对应 Skill 并按其步骤操作，切换画布类型时重新选择。如果刚安装的 Skill 在当前会话还不可用，或客户端不支持 Skill，直接按安装包中的 `SKILL.md` 执行，按需读取它链接的资料。

| 客户端 | 技能目录 |
| --- | --- |
| [Codex](https://developers.openai.com/codex/skills/) | `$CODEX_HOME/skills/`，默认 `~/.codex/skills/` |
| [Claude Code](https://code.claude.com/docs/en/skills) | `~/.claude/skills/` |
| [OpenCode](https://opencode.ai/docs/skills/) | `~/.config/opencode/skills/` |

## 连接指定画布

从「画布助手」复制的指令带有当前标签页的画布编号。

1. 在当前客户端检查 `perler_canvas`。如果尚未配置，请先[安装](INSTALL.md#手动安装)。已配置但工具未加载时，保留编辑器标签页并重新加载客户端。
2. 确认 `canvas_connect` 的工具说明包含 `Connect directly`，且接受 `editorRef`。连接 3D 编辑器时，确认 `canvas_draw_3d` 支持 `model`。缺少相应功能时请[升级](INSTALL.md#检查与升级)。
3. 将 `#` 后的 12 位字符作为 `editorRef` 传给 `canvas_connect`。仅在指令自带 `browserAccess` 时原样传入。连接 3D 时同时传 `kind: "3d"`。用 `canvas_inspect` 确认连接。编号失效时，从原图纸重新复制指令。

从本机 3D 编辑器复制的指令会带上 `--origin-3d` 和本机地址。将这两个参数追加到本次 `serve` 命令后，保持主机名和端口与原标签页一致。使用官网时省略这两个参数。

## 验证自动建模

在客户端的工具列表查找 `canvas_model_3d`。若缺失，请升级并重新加载 MCP。支持本地 stdio 的客户端可直接调用，无需 Python 或浏览器插件。

可让 AI 在空白 3D 工程试画安装包里的 `red-bot.json`。把示例的 `name` 和 `forms` 与当前 `canvasId`、`expectedRevision`、新 `requestId` 一起传给 `canvas_model_3d`。工具只接收 JSON 参数，不能传文件路径。预期为 3,836 颗豆、14 张层板和 8 枚榫销。检查预览后用新请求编号调用 `canvas_commit`。

## 手动安装

需要 Node.js 22.16+ 和支持本地 stdio MCP 的客户端。用 `node -p "process.execPath"` 查看 Node.js 的绝对路径。

1. 查看仓库根目录的 [install.json](install.json)，从 [GitHub Releases](https://github.com/sunlightcold/magic-perler-canvas-mcp/releases) 下载对应 `tag` 的 `magic-perler-canvas-mcp-<版本>.zip`。若没有对应版本，在该清单所在的源码目录依次运行 `npm ci` 和 `npm run build:release`，使用 `dist/release/` 中的文件。
2. 将安装文件放在固定目录，例如 `~/.local/share/magic-perler-canvas-mcp/<版本>/`。
3. 对仓库清单中 `asset` 指定的 `.mjs` 文件运行以下命令，确认结果与仓库清单的 `sha256` 一致。Skill 文件也用同一份清单校验。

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

确认 `perler_canvas` 已启动、`canvas_connect` 接受 `editorRef`，并按[绘制 Skill](INSTALL.md#安装与使用绘制-skill)一节安装和核对所需 Skill。必要时重新加载客户端。

## 开始绘制

2D 和 3D 编辑器共用 `perler_canvas`。在支持 3D 的站点，可以直接说“新建一个 3D 工程，做一只带底座的小猫”。

浏览器询问是否允许访问「设备上的应用」或「本地网络」时，由用户在画布页选择「允许」。若已阻止，可从地址栏左侧的网站设置中开启。

- **新建**　说“用 31×31 的画布画一座灯塔”。助手在默认浏览器打开空白图纸。
- **续画**　首次连接时点开编辑器的「AI」，在 90 秒内让 AI 连接。连接成功后，同一浏览器配置下的同一网站可在 30 分钟内识别该助手。助手重启或识别过期后，重新点开「AI」。
- **指定某张图**　从「画布助手」复制指令。关闭或刷新页面后需重新复制。未指定时，助手会选择当前浏览器配置里最近操作的同类编辑器。使用多个浏览器或个人资料时，请复制指令指定图纸。
- **暂停或停止**　使用画布上的悬浮按钮。停止后本次连接结束，已画的内容保留。

连接后，AI 可以新建或切换像素图层，直接绘制，也可以撤销和重做当前图纸里的操作，包括你刚画的一笔。

## 检查与升级

助手使用时会自动检查更新，检查成功后 24 小时内不再重复查询。也可以手动检查。

```sh
node "<助手文件>" check-update
```

有兼容更新时可以继续绘制。遇到 `VERSION_MISMATCH` 时，请先保存图纸，再升级助手。

1. 断开画布连接，按上方安装步骤核对新文件，放入新目录。
2. 在 `perler_canvas` 配置中替换助手文件路径，按新清单检查并更新已安装的绘制 Skill，重启客户端。
3. 刷新已保存的图纸，重新连接。待确认的修改需要重新预览。

如需关闭联网检查，在客户端的 `serve` 参数和本机命令后都加上 `--offline`，或设置 `MAGIC_PERLER_MCP_OFFLINE=1`。

## 卸载

停止绘制，从客户端移除 `perler_canvas` 后删除安装目录。Codex 使用 `codex mcp remove perler_canvas`。如需同时移除 Skill，只删除本次安装且未自行改动的技能目录。
