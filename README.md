# Rivlet

Interactive vector animations in a plain JSON format, with a ~50 kB WebAssembly player for the web, a browser studio, and CLI/MCP tools for AI agents. Inspired by Rive and Lottie, built for icons, logos, and small UI illustrations.

**[Live Demo (rivlet.dev)](https://rivlet.dev)** · **[Rivlet Studio](https://rivlet.dev/studio/)** · **[Format spec](docs/format.md)** · **[Package docs](packages/rivlet/README.md)** · **[CLI & MCP](packages/rivlet-cli/README.md)**

![Rivlet live preview](docs/preview.gif)

```tsx
import { Rivlet } from "rivlet-web/react";
import compass from "./compass.rivlet.json";

export const Compass = () => <Rivlet data={compass} />;
```

```html
<rivlet-player src="compass.rivlet.json" hover-target=".card"></rivlet-player>
```

- **Open JSON format.** Drawings, timelines, and state machines live in one `.rivlet.json` file you can diff in git, edit visually, or generate with scripts and AI models.
- **Interruptible transitions.** Leaving a hover mid-animation blends from the live pose on screen rather than snapping back.
- **Vector features.** Path morphing, springs, cubic bezier easing, trimmed strokes, linear and radial gradients, clip paths, and nested components with independent clocks.
- **No watermark, no runtime fee.** MIT licensed.

## Size and performance

Measured on the eight demo animations in `demo/animations/` (Apple Silicon, Bun / V8, `scripts/sizes.mjs` and `scripts/smoke.mjs`):

| Metric | Measured |
|---|---|
| `rivlet-player.wasm` (loaded once per page) | **49.6 kB Brotli** (59.5 kB gzip, 143.3 kB raw), **0 host imports** |
| `rivlet.js` (single-file browser bundle) | **4.7 kB Brotli** (5.3 kB gzip, 12.9 kB raw) |
| `rivlet-web/react` (unminified ESM) | **7.4 kB Brotli** (8.5 kB gzip) |
| Demo animations (8 files, `compass` to `rocket`) | **1.4 to 2.8 kB Brotli** each |
| Frame evaluation in WASM (`step` + `RV2D` emit) | **~25 to 140 us / frame** (16.6 ms budget at 60 fps) |
| 4-frame 256 px PNG filmstrip (`rivlet-render.wasm`, no browser) | **19 to 42 ms** (47 to 76 ms including process startup) |
| Idle behaviour | `requestAnimationFrame` stops when nothing moves |
| Memory across 400 load/destroy cycles | Flat heap (~1.5 MiB WASM memory) |

### Runtime size comparison

Measured from npm packages (minified JS + WASM where applicable, `gzip -9`, `brotli -11`, December 2026):

| Runtime | Raw | Gzip | Brotli | State machines |
|---|---:|---:|---:|---|
| **`rivlet-web` 0.1.1** (`rivlet.js` + `rivlet-player.wasm`) | **152.5 kB** | **63.4 kB** | **53.0 kB** | Yes |
| `lottie-web` 5.13.0 (`lottie_light.min.js`, SVG only) | 164.4 kB | 45.5 kB | 39.4 kB | No |
| `lottie-web` 5.13.0 (`lottie.min.js`, full) | 298.5 kB | 74.5 kB | 62.3 kB | No |
| `@lottiefiles/dotlottie-web` 0.86.0 (minified JS + WASM) | 1,357.1 kB | 514.6 kB | 396.4 kB | Yes |
| `@rive-app/canvas` 2.61.0 (minified JS + WASM) | 2,751.5 kB | 1,098.8 kB | 867.8 kB | Yes |

Rive and dotLottie ship a larger feature set (skeletal rigs, meshes, text, audio, effects), which accounts for much of the difference. Rivlet stays small by scoping to vector icons and UI illustrations.

The engine is written in [Blood](https://github.com/anomalyco/blood) (`0.0.25`, pre-alpha) and compiled to freestanding `wasm32`. Web apps installing `rivlet-web` use the prebuilt `.wasm` and JavaScript files and never need the Blood compiler.

## What Rivlet does (and does not do)

| Capability | Rivlet | Rive | Lottie / dotLottie |
|---|---|---|---|
| Format | Open JSON (`.rivlet.json`) | Proprietary binary (`.riv`) | Open JSON / ZIP |
| Interactive state machine + pose blending | Yes (single-layer) | Yes (multi-layer, blend trees) | dotLottie v2 |
| Path morphing, springs, trim paths, gradients, clip paths | Yes | Yes | Mostly (no native springs) |
| Nested components with own clocks | Yes | Yes | Precomps |
| Skeletal rigging, bones, IK, mesh deformation | No | Yes | No |
| ViewModels, data binding, runtime text, audio | No | Yes | Text / expressions (Lottie) |
| Raster images, 3D layers, blur/drop-shadow effects | No | Images, blend modes | Yes |
| Native iOS / Android / Flutter / Unity runtimes | Web only (Canvas 2D) | Yes | Yes |
| Visual vector drawing (pen tool, boolean ops) | No (import SVG from Figma) | Yes | External (AE / Figma) |

Current engine limitations worth knowing before adopting Rivlet:

- **Group opacity is not isolated.** Overlapping shapes inside a faded group show through each other instead of compositing offscreen first.
- **Single-layer state machine.** One active state runs at a time (plus `blendMs` crossfade from the previous pose). Parallel loops use nested components instead.
- **Static gradients and clip paths.** Linear/radial gradients and vector `clipPath` shapes move with their node, but gradient stops and clip paths cannot be keyframed over time.
- **No `stroke-dasharray`, blend modes, or alpha mattes.** Strokes support `trimStart` / `trimEnd` / `trimOffset`, not dashed patterns.
- **Studio component editing.** You can place, move, and time component instances in Studio, while editing a component's internal nodes still happens in JSON.

## AI-native workflow (MCP, CLI, and Skill)

Plain JSON means AI models can author animations directly, validate them against the Blood engine, and inspect their own output visually via PNG filmstrips without launching a browser.

### MCP server

Connect Claude Code, Claude Desktop, Cursor, or any stdio MCP host:

```sh
claude mcp add rivlet -- npx -y rivlet-cli mcp
```

```json
{
  "mcpServers": {
    "rivlet": { "command": "npx", "args": ["-y", "rivlet-cli", "mcp"] }
  }
}
```

*(From a local checkout after `bun run build`, use `node /path/to/rivlet/packages/rivlet-cli/dist/cli.js mcp`.)*

Exposed tools: `rivlet_schema`, `rivlet_validate`, `rivlet_import_svg`, `rivlet_migrate`, `rivlet_render_preview` (returns a PNG filmstrip as an MCP image block), and `rivlet_export`, plus the `rivlet://format` resource.

### CLI and Agent Skill

For coding agents that prefer shell tools, load [skills/rivlet/SKILL.md](skills/rivlet/SKILL.md) and use `rivlet-cli`:

```sh
rivlet import-svg icon.svg -o icon.rivlet.json
rivlet validate icon.rivlet.json
rivlet render icon.rivlet.json --times 0,200,450,800 --hover -o /tmp/check.png
rivlet export icon.rivlet.json -o preview.html
```

## Migrating from Lottie or Rive

```sh
rivlet inspect old.lottie
rivlet migrate old.lottie -o icon.rivlet.json --interactive hover
rivlet migrate old.riv -o icon.rivlet.json
```

- **Lottie (`.json` and `.lottie`):** converts shapes, animated morphing paths, trim paths, linear and radial gradients, transforms, cubic bezier keyframes, clip masks, precomps (as components), and dotLottie v2 state machines. Verified across 227 public Lottie samples.
- **Rive (`.riv`, best-effort):** decodes Rive's binary format directly (artboards, paths, shapes, paints, trims, clips, eases, and state machines). Unsupported features (bones, meshes, constraints, ViewModels, text, expressions, effects) emit structured warnings with stable codes rather than failing silently; simple Rive bones are baked into outline keyframes.

## Rivlet Studio

The browser editor runs at [rivlet.dev/studio/](https://rivlet.dev/studio/) (or locally via `bun run studio`) and installs as a desktop PWA. Files stay on your machine.

- Import SVG files or paste SVG straight from Figma.
- Edit transforms, pivots, fills, strokes, trim paths, keyframes, bezier/spring easing, and state machines.
- Press `P` to test hover, click, and custom inputs live.
- Use **Copy code** for React (`rivlet-web/react`), HTML (`<rivlet-player>`), standalone single-file HTML, or an SVG frame snapshot.

| Shortcut | Action |
|---|---|
| `Space` | Play or pause. Hold and drag to pan. |
| `P` | Toggle Edit and Preview |
| `K` | Toggle Auto-Key |
| `,` / `.` | Previous / next keyframe |
| `Home` / `End` | Start / end of timeline |
| Arrow keys | Nudge selection by 1 px (`Shift` for 10 px) |
| `Cmd/Ctrl + O`, `S` | Open, export `.rivlet.json` |
| `Cmd/Ctrl + Z`, `Shift+Z` | Undo, redo |
| `Cmd/Ctrl + 0`, `+`, `-` | Fit, zoom in, zoom out |

## Building from source

Requires [Bun](https://bun.sh), [Blood](https://github.com/anomalyco/blood) `0.0.25`, and LLVM with `wasm-ld` (`brew install llvm lld` on macOS). Compiled `.wasm` and `dist/` outputs are gitignored, so build once first:

```sh
bun install
bun run build
bun run dev        # demo at http://localhost:4880, Studio at /studio/
bun run studio     # start server and open Studio
bun run build:site # static demo + Studio bundle in dist-site/
```

| Directory | Contents |
|---|---|
| `engine/` | Pure-Blood engine (`caps: []`): parser, evaluator, state machine, geometry, SVG importer |
| `render/` | Pure-Blood anti-aliased RGBA8 rasterizer for CLI/MCP PNG filmstrips |
| `wasm/` | Freestanding `wasm32` C ABI (`rivlet-player.wasm`, `rivlet-editor.wasm`, `rivlet-render.wasm`) |
| `packages/rivlet/` | Web runtime (`rivlet-web`, `rivlet-web/react`, `rivlet-web/element`, `rivlet-web/inline`, `rivlet-web/export`) |
| `packages/rivlet-migrate/` | Lottie, dotLottie, and Rive `.riv` converter |
| `packages/rivlet-cli/` | Node/Bun CLI and native stdio MCP server (`rivlet-cli`) |
| `studio/` | Browser Studio in plain ES modules (no build step) |
| `demo/` | Showcase page and eight animations generated by `scripts/draw-demo.mjs` |
| `skills/rivlet/` | Agent Skill for authoring and visually verifying `.rivlet.json` files |
| `docs/format.md` | `.rivlet.json` v1.1 spec and `RV2D` command buffer reference |

## Tests

```sh
blood check && blood lint && blood test
bun run typecheck
bun run test           # migrate, CLI, and MCP stdio tests (Node + Bun)
bun run smoke          # all three wasm modules across all demo animations
bun run test:render    # compares Blood rasterizer against Chrome Canvas 2D
bun run test:package   # React and <rivlet-player> in a real browser
bun run test:studio    # end-to-end Studio tests
bun run test:site      # verifies the built static site
```

Set `RIVLET_BROWSER=webkit` or `RIVLET_BROWSER=firefox` (and `BROWSER_PATH` if needed) to run browser suites on other engines.

## License

[MIT](LICENSE)
