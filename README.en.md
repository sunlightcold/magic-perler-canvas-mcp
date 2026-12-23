# 幻彩拼豆 Canvas MCP

[简体中文](README.md) · **English**　|　[Installation](INSTALL.en.md) · [Tool reference](TOOLS.en.md) · [Development and testing](VERIFICATION.en.md)

Give your AI an idea or a reference image. It can draw a bead pattern from scratch in 幻彩拼豆 or pick up where you left off.

| [Lighthouse at sunset](examples/beacon.json) | [Lighthouse by moonlight](examples/moonlight.json) |
| :---: | :---: |
| ![Red and white lighthouse against an orange sunset](examples/beacon.png) | ![Red and white lighthouse under stars and a crescent moon](examples/moonlight.png) |

## Install with one prompt

Already in the editor? Choose **Canvas assistant → Copy for AI**, paste into Codex or Claude Code, and add what you want to draw. The prompt asks your AI to install MCP and the matching skill as needed, connect to this canvas and use the skill to draw.

To install separately, send this message.

```text
Follow https://github.com/sunlightcold/magic-perler-canvas-mcp/blob/main/INSTALL.en.md to install 幻彩拼豆 Canvas MCP and both drawing skills in this client. Use the matching skill when drawing.
```

Tell your AI what to draw. New canvases open automatically. Existing patterns stay in their original tab.

## Prompts to try

**Automatic layered model**

> Make a red robot with gold ear cups and ice blue eyes. Round the shell, save beads where possible and show me the front, side and back first.

`canvas_model_3d` divides each section into sheets, places pins and previews the assembly. Enable hollowing to compare bead counts with the solid version. [Robot data](examples/red-bot.json) · [Modeling guide](TOOLS.en.md#automatic-layered-models)

**Prepare for assembly**

> Group the head, body and accessories. Check which tabs pass through their slots, pack the pieces on 104 × 104 boards and list the beads for each board.

Choose **Export patterns** in the 3D editor to inspect the layout, open a detailed pattern, save a page as PNG or download the full PDF. [Boards and joints](TOOLS.en.md#boards-and-joints)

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
