# Install 幻彩拼豆 Canvas MCP

[简体中文](INSTALL.md) · **English**

## Install with one prompt

```text
Install 幻彩拼豆 Canvas MCP from https://github.com/sunlightcold/magic-perler-canvas-mcp
```

After installation, run the pairing command in your terminal and follow the first-time pairing steps below.

## Manual installation

You’ll need Node.js 22.16+ and a client that supports local stdio MCP servers. Run `node -p "process.execPath"` to find the absolute path to Node.js.

1. Download `magic-perler-canvas-mcp-<version>.zip` from [GitHub Releases](https://github.com/sunlightcold/magic-perler-canvas-mcp/releases). If no package is available, run `npm ci` followed by `npm run build:release` in the repository root and use the files in `dist/release/`.
2. Place the installation files in a permanent directory such as `~/.local/share/magic-perler-canvas-mcp/<version>/`.
3. Find the `.mjs` file named in `asset` in [install.json](install.json). Run the command below and check that the result matches `sha256` in the manifest.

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

Reload your client and check that `perler_canvas` is running. Before pairing, `NOT_CONNECTED` means the helper is waiting for a canvas.

## First-time pairing

Keep your client running. Choose one command below and run it in your terminal. Use the 幻彩拼豆 site’s scheme, host, and port if needed for `<site origin>`. Omit the page path and trailing slash. Enter the code only in the web editor within 90 seconds.

**Create new canvases and edit existing patterns**

```sh
node "<helper>" pair --origin "<site origin>" --allow-create --locale en
```

Once you have the code, ask your AI to create a canvas. On the page that opens, enter the code and select **Pair and allow creation**. You can now create canvases from chat using the same browser profile. The default size is 50 × 50 cells. The `--locale en` option opens new canvases in English.

**Edit existing patterns only**

```sh
node "<helper>" pair --origin "<site origin>"
```

Open the pattern, select **Desktop drawing** → **Connect assistant**, and enter the code. Choose **Draw on a new layer** to create a separate layer on the first stroke, or **Draw on the current layer** to edit existing pixels.

### Reconnect or change settings

- **Connect an existing pattern.** Run `node "<helper>" attach`. Select **Connect assistant** and choose a layer in the target editor within 90 seconds. Before switching patterns, select **Disconnect** and wait for the current pattern to finish saving.
- **Expired code.** Run the same `pair` command again to get a fresh code.
- **Connection issues.** Check that your desktop browser allows local network access for the site. Use HTTPS, or `http://localhost` or `http://127.0.0.1` for local development. The browser needs Web Locks, Web Crypto, IndexedDB, and BroadcastChannel.
- **Change sites or creation permissions.** Select **Forget assistant** in the editor, run `node "<helper>" forget`, and pair again with the new options.

## Check for updates and upgrade

The helper checks for updates when you use it and waits 24 hours after a successful check. To check now, run the following command.

```sh
node "<helper>" check-update
```

You can keep drawing when a compatible update is available. If you see `VERSION_MISMATCH`, save your work before upgrading.

1. Disconnect the canvas. Verify the new files as described above and place them in a new directory.
2. Update the helper path in `perler_canvas` and restart your client.
3. Reload your saved pattern and reconnect. Generate a fresh preview for any pending changes.

To turn off online checks, append `--offline` to the client’s `serve` arguments and your terminal commands, or set `MAGIC_PERLER_MCP_OFFLINE=1`.

## Uninstall

Save the pattern, disconnect, and select **Forget assistant** in the web editor. Run `node "<helper>" forget` to clear the local pairing. Remove `perler_canvas` from the client, then delete the helper’s installation directory. In Codex, use `codex mcp remove perler_canvas`.
