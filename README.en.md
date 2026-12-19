# 幻彩拼豆 Canvas MCP

[简体中文](README.md) · **English**　|　[Installation](INSTALL.en.md) · [Tool reference](TOOLS.en.md) · [Development and testing](VERIFICATION.en.md)

Give your AI an idea or a reference image. It can draw a bead pattern from scratch in 幻彩拼豆 or pick up where you left off.

| [Lighthouse at sunset](examples/beacon.json) | [Lighthouse by moonlight](examples/moonlight.json) |
| :---: | :---: |
| ![Red and white lighthouse against an orange sunset](examples/beacon.png) | ![Red and white lighthouse under stars and a crescent moon](examples/moonlight.png) |

## Install with one prompt

Already in the editor? Choose **Canvas assistant → Copy for AI**, paste into Codex or Claude Code, and add what you want to draw. Your AI can install MCP if needed and connect to that canvas.

To install separately, send this message.

```text
Install 幻彩拼豆 Canvas MCP from https://github.com/sunlightcold/magic-perler-canvas-mcp
```

Once installed, tell your AI what to draw. New patterns open automatically. To continue a pattern, open it in your default browser.

## Prompts to try

**Automatic layered model**

> Make a red robot with raised gold ear cups and ice blue eyes. Check pin placement and balance, then show front and isometric previews.

Use `canvas_model_3d` to match the current palette, slice a volume into sheets, add pins and check the preview. It needs no Python or client-specific skill. [Robot data](examples/red-bot.json) · [Modeling guide](TOOLS.en.md#automatic-layered-models)

**Start from an idea**

```text
Create a 31×31 bead pattern of a red and white lighthouse by the sea, with a sunset and waves in the background.
```

**Draw from a reference**

```text
Draw the cat in this photo as a 48×48 bead pattern. Keep the markings on its face and the shape of its ears. Leave the background empty.
```

**Build a 3D model**

```text
Start a new 3D scene and make a cat that slots into a base. Give it a white chest and a tail that curls up to the right.
```

**Edit the current pattern**

```text
Turn the sunset into a moonlit sky. Keep the lighthouse and coastline intact. Show me the result and wait for my approval before applying it.
```

[Recolor and undo](TOOLS.en.md#preview-a-recolor-and-undo-it) · [Check for updates and upgrade](INSTALL.en.md#check-for-updates-and-upgrade) · [Uninstall](INSTALL.en.md#uninstall)
