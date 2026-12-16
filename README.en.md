# 幻彩拼豆 Canvas MCP

[简体中文](README.md) · **English**　|　[Installation](INSTALL.en.md) · [Tool reference](TOOLS.en.md) · [Development and testing](VERIFICATION.en.md)

Give your AI an idea or a reference image. It can draw a bead pattern from scratch in 幻彩拼豆 or pick up where you left off.

| [Lighthouse at sunset](examples/beacon.json) | [Lighthouse by moonlight](examples/moonlight.json) |
| :---: | :---: |
| ![Red and white lighthouse against an orange sunset](examples/beacon.png) | ![Red and white lighthouse under stars and a crescent moon](examples/moonlight.png) |

## Install with one prompt

Send this to Codex or Claude Code.

```text
Install 幻彩拼豆 Canvas MCP from https://github.com/sunlightcold/magic-perler-canvas-mcp
```

After installation, run the [pairing command](INSTALL.en.md#first-time-pairing) in your terminal. The code is valid for 90 seconds.

- **Start a new canvas.** Include `--allow-create` when pairing. Once you have the code, ask your AI to create a pattern and enter the code on the page that opens.
- **Continue a pattern.** Open it in the editor, select **Connect assistant**, enter the code, and choose a layer.

## Prompts to try

**Start from an idea**

```text
Create a 31×31 bead pattern of a red and white lighthouse by the sea, with a sunset and waves in the background.
```

**Draw from a reference**

```text
Turn this photo into a 104×104 bead pattern. Keep the person’s silhouette and expression, and simplify the background.
```

**Edit the current pattern**

```text
Turn the sunset into a moonlit sky. Keep the lighthouse and coastline intact. Show me the result and wait for my approval before applying it.
```

[Recolor and undo](TOOLS.en.md#preview-a-recolor-and-undo-it) · [Check for updates and upgrade](INSTALL.en.md#check-for-updates-and-upgrade) · [Uninstall](INSTALL.en.md#uninstall)
