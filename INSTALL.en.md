# Install 幻彩拼豆 Canvas MCP

[简体中文](INSTALL.md) · **English**

## Install with one prompt

Already in the editor? Choose **Canvas assistant → Copy for AI** and paste the prompt into your AI chat along with what you want to draw. To install separately, send this message.

```text
Follow https://github.com/sunlightcold/magic-perler-canvas-mcp/blob/main/INSTALL.en.md to install 幻彩拼豆 Canvas MCP and both drawing skills in this client. Use the matching skill when drawing.
```

For an installation-only request, stop after verifying the tools and skills. During a connection, notify the user once in chat only if `canvas_inspect` returns `browserPermission` or a browser prompt explicitly requests consent. Stay silent when access is granted, the editor is loading, or a reconnect proceeds normally.

## Install and use the drawing skills

Configure only the current client. Install both skills for a standalone setup. A prompt copied from the editor names one skill. Check that skill even if `perler_canvas` is already configured.

| Task | Skill file | Codex invocation |
| --- | --- | --- |
| 2D pixel art, reference images and recoloring | [draw-perler-pixel-art](skills/draw-perler-pixel-art/SKILL.md) | `$draw-perler-pixel-art` |
| 3D modeling, parts and assembly | [design-3d-perler](skills/design-3d-perler/SKILL.md) | `$design-3d-perler` |

Codex uses `$` to invoke a skill explicitly. Omit `$` in directory names and use the plain skill name in other clients.

1. Get the package as described in [Manual installation](INSTALL.en.md#manual-installation). For each required skill in [install.json](install.json), verify `SKILL.md` and every file listed in `references`. Run the checksum command on each `path` and compare it with its `sha256`. If the manifest or files are missing, get the newer package or build from source.
2. Copy each required `skills/<name>/` folder into the current client’s skills directory, keeping all subdirectories. Skip installation only if all checksums match. Only replace an older release file if you can verify that it is unmodified. Preserve user customizations.
3. Check the client’s skills list for the expected names and enabled status. Load the matching skill before drawing and follow its instructions. Select again when switching between 2D and 3D. If the client lacks skill support or the session has not loaded the skill yet, follow `SKILL.md` directly from the package and read linked references as needed.

| Client | Skills directory |
| --- | --- |
| [Codex](https://developers.openai.com/codex/skills/) | `$CODEX_HOME/skills/`, defaulting to `~/.codex/skills/` |
| [Claude Code](https://code.claude.com/docs/en/skills) | `~/.claude/skills/` |
| [OpenCode](https://opencode.ai/docs/skills/) | `~/.config/opencode/skills/` |

## Connect to a specific canvas

A prompt copied from **Canvas assistant** includes a reference to that editor tab.

1. Check for `perler_canvas` in the current client. [Install it](INSTALL.en.md#manual-installation) if missing. If it is configured but its tools are unavailable, keep the editor tab open and reload the client.
2. Check that the `canvas_connect` description includes `Connect directly` and the tool accepts `editorRef`. For 3D, check that `canvas_draw_3d` supports `model`. [Upgrade](INSTALL.en.md#check-for-updates-and-upgrade) if either required feature is missing.
3. Pass the 12 characters after `#` to `canvas_connect` as `editorRef`. Pass `browserAccess` only if present in the copied prompt. For a 3D scene, include `kind: "3d"`. Confirm the connection with `canvas_inspect`. If the reference has expired, copy a fresh prompt from the original pattern.

Prompts copied from a local 3D editor include `--origin-3d` and the local origin. Append both to `serve` for this session, keeping the exact hostname and port of the original tab. Omit them on the public site.

## Verify automatic modeling

Look for `canvas_model_3d` in the client tool list. If missing, upgrade and reload MCP. A local stdio client needs no Python or browser extension.

In a blank 3D scene, pass the `name` and `forms` from the bundled `red-bot.json` together with the current `canvasId`, `expectedRevision` and a new `requestId` to `canvas_model_3d`. Pass JSON values, never a path. Expect 3,836 beads, 14 sheets and 8 pins. Review before calling `canvas_commit` with a new request ID.

## Manual installation

You’ll need Node.js 22.16+ and a client that supports local stdio MCP servers. Run `node -p "process.execPath"` to find the absolute path to Node.js.

1. Check the `tag` in the repository's [install.json](install.json) and download the matching `magic-perler-canvas-mcp-<version>.zip` from [GitHub Releases](https://github.com/sunlightcold/magic-perler-canvas-mcp/releases). If that version is unavailable, run `npm ci` followed by `npm run build:release` in the same source checkout as the manifest and use the files in `dist/release/`.
2. Place the installation files in a permanent directory such as `~/.local/share/magic-perler-canvas-mcp/<version>/`.
3. Run the command below on the `.mjs` file named in `asset`. Compare the result with `sha256` in the repository manifest. Verify the skill files against that same manifest.

```sh
node -e "const fs=require('node:fs'); console.log(require('node:crypto').createHash('sha256').update(fs.readFileSync(process.argv[1])).digest('hex'))" "<helper>"
```

## Add the server to your client

Replace `<node>` and `<helper>` with absolute paths. Follow the instructions for your client. If you already have a `perler_canvas` entry, follow the upgrade steps below.

### Codex

```sh
codex mcp add perler_canvas -- "<node>" "<helper>" serve
codex mcp get perler_canvas
```

Alternatively, add the following entry directly to your [Codex MCP configuration](https://developers.openai.com/codex/mcp/). Choose one setup method.

```toml
[mcp_servers.perler_canvas]
command = "/absolute/path/to/node"
args = ["/absolute/path/to/verified-file.mjs", "serve"]
```

### Claude Code

This command follows the [Claude Code stdio setup guide](https://code.claude.com/docs/en/mcp). With `--scope user`, the server is available across your projects.

```sh
claude mcp add --transport stdio --scope user perler_canvas -- "<node>" "<helper>" serve
```

### Verify the installation

Check that `perler_canvas` is running and `canvas_connect` accepts `editorRef`. [Install and verify the required skills](INSTALL.en.md#install-and-use-the-drawing-skills). Reload the client if needed.

## Start drawing

Both editors use `perler_canvas`. On a site with the 3D editor, try “Start a new 3D scene and make a cat that slots into a base.”

If your browser asks to access apps on this device or the local network, choose **Allow** on the canvas tab. If you previously blocked access, open site settings to the left of the address bar to allow it.

- **Start from scratch** — Say “Draw a lighthouse on a 31 × 31 canvas.” Your AI opens a blank pattern in the default browser.
- **Continue a pattern** — On first use, open **AI** in the editor and ask your AI to connect within 90 seconds. The same site in that browser profile recognizes the helper for 30 minutes after a successful connection. Open **AI** again after the helper restarts or recognition expires.
- **Specify a particular tab** — Copy the prompt from **Canvas assistant** in that tab. Copy it again if the tab closes or reloads. Without a reference, each browser profile selects the most recently used editor of that kind. Use a copied prompt when using multiple browsers or profiles.
- **Pause or stop** — Use the floating controls on the canvas. Stopping ends this connection and keeps your work.

Your AI can create and switch pixel layers, draw directly, and undo or redo steps in the editor history, including your own latest stroke.

## Check for updates and upgrade

The helper checks for updates when you use it and waits 24 hours after a successful check. To check now, run the following command.

```sh
node "<helper>" check-update
```

You can keep drawing when a compatible update is available. If you see `VERSION_MISMATCH`, save your work before upgrading.

1. Disconnect the canvas. Verify the new files as described above and place them in a new directory.
2. Update the helper path in `perler_canvas`, check the installed drawing skills against the new manifest, update them as needed and restart your client.
3. Reload your saved pattern and reconnect. Generate a fresh preview for any pending changes.

To turn off online checks, append `--offline` to the client’s `serve` arguments and your terminal commands, or set `MAGIC_PERLER_MCP_OFFLINE=1`.

## Uninstall

Stop drawing, remove `perler_canvas` from your client, then delete its installation directory. In Codex, run `codex mcp remove perler_canvas`. To remove the skills as well, delete only unmodified skill folders added during setup.
