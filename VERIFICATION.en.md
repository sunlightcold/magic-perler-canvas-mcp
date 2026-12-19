# Developing and testing 幻彩拼豆 Canvas MCP

[简体中文](VERIFICATION.md) · **English**　|　[Home](README.en.md) · [Installation](INSTALL.en.md) · [Tool reference](TOOLS.en.md)

## Local development

Use Node.js 22.16+ and npm. Run these commands from the repository root.

```sh
npm ci
npm run check
```

`npm run check` checks the source and TypeScript types, builds the development and single-file versions, and tests both. To debug the development build, set your client’s stdio command to `node dist/cli.mjs serve`.

| Location | Responsibility |
| --- | --- |
| `src/cli.mts`, `src/stdio.mts` | Terminal commands, tool descriptions, and MCP calls |
| `src/protocol/` | `canvas.v2` inputs, drawing operations, messages, and encrypted channel |
| `src/access.mts`, `src/socket.mts`, `src/bridge.mts` | Automatic connections, ephemeral keys and disconnection |
| `src/creation.mts`, `src/rpc.mts`, `src/replies.mts` | Canvas creation, request handling, and response validation |
| `src/updates.mts`, `src/updateMonitor.mts` | Release selection, compatibility checks, and update notices |

## Test your changes

- `npm test` covers discovery, automatic connections, duplicate requests, disconnection, and update notices. Tests use temporary directories and simulated release metadata.
- `npm run test:release` starts the single-file helper outside the source directory, checks file hashes and installation links, and compares both tool guides against `tools/list` for parameters, 2D drawing examples, and 3D operation names.
- If you have the Codex CLI, run the command below. It uses a temporary configuration to test registration, discovery, update notices, handling incompatible versions, and server removal.

```sh
CANVAS_CODEX_BIN="$(command -v codex)" npm run test:codex
```

If the 2D and 3D editors run on separate local servers, append `--origin http://localhost:3000 --origin-3d http://127.0.0.1:4178` after `serve`. Replace the example origins with the ones in your browser.

On a site with desktop drawing enabled, test both [creating a blank canvas and connecting an existing pattern](INSTALL.en.md#start-drawing). Use the [six-bead example](TOOLS.en.md#preview-a-recolor-and-undo-it) to check preview, cancellation, application, and undo. Confirm that a manual edit invalidates the previous preview.

## Version compatibility

The build copies `canvasCompatibility` from `package.json` into [install.json](install.json). Set `minimumHelperVersion` to the oldest supported helper and list the canvas protocols accepted by the editor in `supportedProtocols`. The helper version, canvas protocol, and a pattern’s `revision` are independent.

Update both web editors before releasing the `canvas.v2` helper. New launches carry a `v2.` marker and use `/canvas/v2`. During migration, the editors can also recognize unversioned automatic launches with an ephemeral public key. Failed v2 connections never downgrade. Legacy pairing links are unsupported.

| Change | Release settings | Effect on older helpers |
| --- | --- | --- |
| Compatible update | Bump the package version and keep the compatibility range | Show an update notice and continue drawing |
| Raise the minimum version | Update `minimumHelperVersion` | Helpers below the minimum stop processing calls and request an upgrade |
| Migrate the canvas protocol | List both versions in `supportedProtocols` during migration, then remove the old one | Helpers using an unlisted protocol stop processing calls and request an upgrade |

The helper checks the 30 most recent GitHub releases for a matching ZIP and compares `X.Y.Z` or `X.Y.Z-preview.N` versions. For a newer release, it reads `install.json` from the matching tag. Automatic checks run on the next use after 24 hours for a successful check or 1 hour for a failed one. A manual check skips the wait. The editor also verifies the protocol when connecting.

## Build an installation package

1. Match the versions in `package.json` and `package-lock.json`. Check that the compatibility range includes the current helper and protocol. Give each published build a unique version.
2. Run `npm run build:release`. Review the version, filename, compatibility range, and SHA-256 in `dist/release/install.json`. Once verified, run `npm run prepare:release` to update the root manifest.
3. Run `npm run check` again and verify `dist/release/SHA256SUMS`. Place these seven files at the root of the ZIP.

```text
magic-perler-canvas-mcp-<version>.mjs
install.json
INSTALL.md
INSTALL.en.md
red-bot.json
SHA256SUMS
THIRD-PARTY-NOTICES.txt
```

Name the attachment `magic-perler-canvas-mcp-<version>.zip`. Use the manifest’s `tag` for the GitHub Release and select the release type that matches the version.
