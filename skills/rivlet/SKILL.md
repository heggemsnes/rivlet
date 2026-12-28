---
name: rivlet
description: Create, edit, check and export interactive vector animations in the open .rivlet.json format, migrate Lottie (.json, .lottie) and Rive (.riv) files to it, and add them to React, Next.js or plain HTML. Use when the task involves Rivlet, a .rivlet.json file, an animated icon, logo or illustration with hover, click or scroll behaviour, or replacing Lottie or Rive.
---

# Rivlet

A `.rivlet.json` file holds a drawing (`nodes`), movements (`timelines`) and the rules for when each plays (`stateMachine`). You can write it by hand, but you cannot judge it by reading it. Work in this loop:

1. Write or edit the file. For a drawing that exists as SVG, start with `rivlet import-svg icon.svg -o icon.rivlet.json`.
2. `rivlet validate icon.rivlet.json`. A mistake is reported with its place: `node "wing": opacity must be a number`.
3. Render a filmstrip and **open the PNG**:

   ```sh
   rivlet render icon.rivlet.json --times 0,200,450,800 --hover -o /tmp/check.png
   ```

4. Fix what looks wrong, and go back to 2.

In a repository without the command installed, use `npx rivlet-cli` in place of `rivlet`. With the MCP server connected, `rivlet_validate` and `rivlet_render_preview` do the same.

## What to look for in the filmstrip

- Does the frame at rest look like the finished drawing? It is what people see most of the time.
- Does anything turn or grow around the wrong point? Then a `pivotX`/`pivotY` is missing.
- Is anything cut off at the edge of the artboard at the extremes, such as the top of a spring?
- Do two frames look the same? Then the movement is over, or the input did nothing. The command prints the state at each time.
- Choose times inside the movement: soon after the start, at the peak, and after the end.

| To see | Add |
|---|---|
| Hover | `--hover` |
| A click | `--fire clickTrigger` |
| Scrolled into view | `--bool Visible=true` |
| Any other input | `--bool name=true`, `--number name=3` |
| Details | `--size 512` with few times |
| Light drawings | `--bg dark` |

All inputs are set at 0 ms and stay as they are.

<!-- guide -->
# Writing `.rivlet.json`

## Rules

- Top level: `version: 1`, `artboard: { width, height, background? }`, `nodes`, and optionally `name`, `timelines`, `components`, `stateMachine`.
- Nodes are drawn in order, so the last one is on top. Every `id` is unique.
- Times are milliseconds, angles are degrees clockwise, y points down.
- Node types: `group` (`children`), `path` (`d`), `rect` (`x y w h rx`), `circle` (`cx cy r`), `ellipse` (`cx cy rx ry`), `instance` (`componentId`).
- Paint: `fill` is a colour or a gradient. `stroke` is `{ color, width, cap, join, trimStart, trimEnd, trimOffset }`. There is no default paint, so a node without either is not seen.
- `transform`: `{ x, y, rotation, skewX, scaleX, scaleY, pivotX, pivotY }`. Coordinates in the shape stay as they are, and `x`, `y` move it from there. **Rotation and scale happen around the pivot, which is 0,0 unless you set it.** Give it the centre of the shape, or the hinge it swings on.
- `clipPath`: path data, or a shape such as `{ "type": "circle", "cx": 50, "cy": 50, "r": 40 }`.
- A track is `{ nodeId, property, keyframes: [{ t, value, ease? }] }`. Properties: `x y rotation scaleX scaleY opacity fillColor strokeColor strokeWidth trimStart trimEnd trimOffset d`.
- Values **replace** what the node has; they are not added to it. What a timeline has no track for stays as drawn.
- `ease` is about the way to the **next** keyframe: `"linear"`, `"hold"`, `{ "cubicBezier": [x1, y1, x2, y2] }` or `{ "spring": { "stiffness": 200, "damping": 14 } }`.
- `loop` is `"once"` (stays at the end), `"loop"` or `"pingpong"`. A loop must end on the values it starts with.
- To scale evenly, animate both `scaleX` and `scaleY`.

## State machine

- Without one, the first timeline plays. With one, only what the current state names in `timelineId` plays. A state without a timeline shows the design as drawn.
- Three inputs are set by the page itself: the bool `isHovered`, the trigger `clickTrigger`, and the bool `Visible` when the page waits for scrolling. Name them exactly like that.
- `blendMs` on a transition fades from **what is on the screen** to the new state, so any movement can be interrupted without a jump. Always give the way out of a hover a `blendMs`.
- `exitTime: 1` waits until the state's timeline has played once. Without it and without conditions, a transition fires at once.
- The first transition in the file that is ready wins. `from: "*"` is any other state, and comes after the state's own.
- Conditions: bool `eq`/`neq`, number `eq`/`neq`/`gt`/`lt`/`gte`/`lte`, trigger `triggered` (no `value`).

## Recipes

Each is a whole file that works as it is.

### Hover, in and out

The state `idle` has no timeline, so leaving blends back to the drawing from wherever it was.

```json
{
  "version": 1, "name": "Arrow", "artboard": { "width": 100, "height": 100 },
  "nodes": [
    { "id": "disc", "type": "circle", "cx": 50, "cy": 50, "r": 34, "fill": "#e8eefc", "transform": { "pivotX": 50, "pivotY": 50 } },
    { "id": "arrow", "type": "path", "d": "M36 50H64M53 39L64 50L53 61", "stroke": { "color": "#1d4ed8", "width": 6, "cap": "round", "join": "round" } }
  ],
  "timelines": [
    { "id": "lean", "durationMs": 500, "tracks": [
      { "nodeId": "disc", "property": "scaleX", "keyframes": [{ "t": 0, "value": 1, "ease": { "spring": { "stiffness": 260, "damping": 14 } } }, { "t": 500, "value": 1.2 }] },
      { "nodeId": "disc", "property": "scaleY", "keyframes": [{ "t": 0, "value": 1, "ease": { "spring": { "stiffness": 260, "damping": 14 } } }, { "t": 500, "value": 1.2 }] },
      { "nodeId": "arrow", "property": "x", "keyframes": [{ "t": 0, "value": 0, "ease": { "cubicBezier": [0.2, 0, 0, 1] } }, { "t": 300, "value": 8 }] }
    ] }
  ],
  "stateMachine": {
    "inputs": [{ "name": "isHovered", "type": "bool" }],
    "initialState": "idle",
    "states": [{ "id": "idle" }, { "id": "hover", "timelineId": "lean" }],
    "transitions": [
      { "from": "idle", "to": "hover", "conditions": [{ "input": "isHovered", "op": "eq", "value": true }], "blendMs": 80 },
      { "from": "hover", "to": "idle", "conditions": [{ "input": "isHovered", "op": "eq", "value": false }], "blendMs": 250 }
    ]
  }
}
```

### Morph one shape into another

Animate `d`. Start both shapes at about the same place, draw them the same way around, and give them equally many subpaths. Numbers of points may differ.

```json
{
  "version": 1, "name": "Play and pause", "artboard": { "width": 100, "height": 100 },
  "nodes": [{ "id": "icon", "type": "path", "d": "M32 26L52 37V63L32 74ZM52 37L76 50V50L52 63Z", "fill": "#111827" }],
  "timelines": [
    { "id": "to-pause", "durationMs": 320, "tracks": [
      { "nodeId": "icon", "property": "d", "keyframes": [
        { "t": 0, "value": "M32 26L52 37V63L32 74ZM52 37L76 50V50L52 63Z", "ease": { "cubicBezier": [0.3, 0, 0, 1] } },
        { "t": 320, "value": "M30 26L44 26V74L30 74ZM56 26L70 26V74L56 74Z" }
      ] }
    ] }
  ],
  "stateMachine": {
    "inputs": [{ "name": "isPlaying", "type": "bool" }],
    "initialState": "play",
    "states": [{ "id": "play" }, { "id": "pause", "timelineId": "to-pause" }],
    "transitions": [
      { "from": "play", "to": "pause", "conditions": [{ "input": "isPlaying", "op": "eq", "value": true }] },
      { "from": "pause", "to": "play", "conditions": [{ "input": "isPlaying", "op": "eq", "value": false }], "blendMs": 250 }
    ]
  }
}
```

### Draw a line

Animate `trimEnd` from 0 to 1. This one has no state machine, so it plays once when it loads.

```json
{
  "version": 1, "name": "Check", "artboard": { "width": 100, "height": 100 },
  "nodes": [
    { "id": "ring", "type": "circle", "cx": 50, "cy": 50, "r": 36, "stroke": { "color": "#16a34a", "width": 6, "cap": "round" }, "transform": { "rotation": -90, "pivotX": 50, "pivotY": 50 } },
    { "id": "tick", "type": "path", "d": "M34 51L46 63L67 40", "stroke": { "color": "#16a34a", "width": 7, "cap": "round", "join": "round" } }
  ],
  "timelines": [
    { "id": "draw", "durationMs": 800, "tracks": [
      { "nodeId": "ring", "property": "trimEnd", "keyframes": [{ "t": 0, "value": 0, "ease": { "cubicBezier": [0.6, 0, 0.2, 1] } }, { "t": 500, "value": 1 }] },
      { "nodeId": "tick", "property": "trimEnd", "keyframes": [{ "t": 420, "value": 0, "ease": { "cubicBezier": [0.2, 0, 0, 1] } }, { "t": 800, "value": 1 }] }
    ] }
  ]
}
```

### A burst on click

The trigger starts it, and `exitTime: 1` brings it back when it is over. The ring has `opacity: 0` in the design, so it is only seen during the burst. The way from `burst` to itself lets an eager finger start it again.

```json
{
  "version": 1, "name": "Like", "artboard": { "width": 100, "height": 100 },
  "nodes": [
    { "id": "ring", "type": "circle", "cx": 50, "cy": 54, "r": 38, "opacity": 0, "stroke": { "color": "#fb7185", "width": 10 }, "transform": { "pivotX": 50, "pivotY": 54 } },
    { "id": "heart", "type": "path", "d": "M50 70C30 57 32 38 42 38C47 38 50 43 50 45C50 43 53 38 58 38C68 38 70 57 50 70Z", "fill": "#e11d48", "transform": { "pivotX": 50, "pivotY": 54 } }
  ],
  "timelines": [
    { "id": "pop", "durationMs": 600, "tracks": [
      { "nodeId": "heart", "property": "scaleX", "keyframes": [{ "t": 0, "value": 1 }, { "t": 90, "value": 0.75, "ease": { "spring": { "stiffness": 420, "damping": 13 } } }, { "t": 600, "value": 1 }] },
      { "nodeId": "heart", "property": "scaleY", "keyframes": [{ "t": 0, "value": 1 }, { "t": 90, "value": 0.75, "ease": { "spring": { "stiffness": 420, "damping": 13 } } }, { "t": 600, "value": 1 }] },
      { "nodeId": "ring", "property": "opacity", "keyframes": [{ "t": 0, "value": 0, "ease": "hold" }, { "t": 90, "value": 1 }] },
      { "nodeId": "ring", "property": "scaleX", "keyframes": [{ "t": 90, "value": 0.4, "ease": { "cubicBezier": [0.1, 0.7, 0.2, 1] } }, { "t": 550, "value": 1.1 }] },
      { "nodeId": "ring", "property": "scaleY", "keyframes": [{ "t": 90, "value": 0.4, "ease": { "cubicBezier": [0.1, 0.7, 0.2, 1] } }, { "t": 550, "value": 1.1 }] },
      { "nodeId": "ring", "property": "strokeWidth", "keyframes": [{ "t": 90, "value": 10 }, { "t": 550, "value": 0 }] }
    ] }
  ],
  "stateMachine": {
    "inputs": [{ "name": "clickTrigger", "type": "trigger" }],
    "initialState": "idle",
    "states": [{ "id": "idle" }, { "id": "burst", "timelineId": "pop" }],
    "transitions": [
      { "from": "idle", "to": "burst", "conditions": [{ "input": "clickTrigger", "op": "triggered" }] },
      { "from": "burst", "to": "burst", "conditions": [{ "input": "clickTrigger", "op": "triggered" }] },
      { "from": "burst", "to": "idle", "exitTime": 1, "blendMs": 100 }
    ]
  }
}
```

### The same drawing many times

A component has timelines of its own, and each `instance` plays one from its own `timeOffsetMs` and at its own `speed`. Its clock starts with the document and goes on through every state, so use components for loops and not for what a click starts.

```json
{
  "version": 1, "name": "Loading", "artboard": { "width": 100, "height": 60 },
  "components": [
    { "id": "dot", "width": 20, "height": 60, "nodes": [{ "id": "ball", "type": "circle", "cx": 10, "cy": 40, "r": 7, "fill": "#4f46e5" }],
      "timelines": [{ "id": "bounce", "durationMs": 450, "loop": "pingpong", "tracks": [
        { "nodeId": "ball", "property": "y", "keyframes": [{ "t": 0, "value": 0, "ease": { "cubicBezier": [0.45, 0, 0.55, 1] } }, { "t": 450, "value": -20 }] }
      ] }] }
  ],
  "nodes": [
    { "id": "dot-1", "type": "instance", "componentId": "dot", "timeOffsetMs": 300, "transform": { "x": 15 } },
    { "id": "dot-2", "type": "instance", "componentId": "dot", "timeOffsetMs": 150, "transform": { "x": 40 } },
    { "id": "dot-3", "type": "instance", "componentId": "dot", "transform": { "x": 65 } }
  ]
}
```

### Come in when scrolled into view

Draw the finished picture. The state `hidden` moves everything out of sight with single keyframes, and `enter` brings it in from there. On the page, turn on `playWhenVisible`.

```json
{
  "version": 1, "name": "Bars", "artboard": { "width": 100, "height": 100 },
  "nodes": [
    { "id": "low", "type": "rect", "x": 16, "y": 54, "w": 18, "h": 32, "rx": 3, "fill": "#99f6e4", "transform": { "pivotY": 86 } },
    { "id": "middle", "type": "rect", "x": 41, "y": 36, "w": 18, "h": 50, "rx": 3, "fill": "#2dd4bf", "transform": { "pivotY": 86 } },
    { "id": "high", "type": "rect", "x": 66, "y": 16, "w": 18, "h": 70, "rx": 3, "fill": "#0f766e", "transform": { "pivotY": 86 } }
  ],
  "timelines": [
    { "id": "out", "durationMs": 1, "tracks": [
      { "nodeId": "low", "property": "scaleY", "keyframes": [{ "t": 0, "value": 0 }] },
      { "nodeId": "middle", "property": "scaleY", "keyframes": [{ "t": 0, "value": 0 }] },
      { "nodeId": "high", "property": "scaleY", "keyframes": [{ "t": 0, "value": 0 }] }
    ] },
    { "id": "grow", "durationMs": 900, "tracks": [
      { "nodeId": "low", "property": "scaleY", "keyframes": [{ "t": 0, "value": 0, "ease": { "cubicBezier": [0.2, 0.9, 0.2, 1] } }, { "t": 600, "value": 1 }] },
      { "nodeId": "middle", "property": "scaleY", "keyframes": [{ "t": 150, "value": 0, "ease": { "cubicBezier": [0.2, 0.9, 0.2, 1] } }, { "t": 750, "value": 1 }] },
      { "nodeId": "high", "property": "scaleY", "keyframes": [{ "t": 300, "value": 0, "ease": { "cubicBezier": [0.2, 0.9, 0.2, 1] } }, { "t": 900, "value": 1 }] }
    ] }
  ],
  "stateMachine": {
    "inputs": [{ "name": "Visible", "type": "bool" }],
    "initialState": "hidden",
    "states": [{ "id": "hidden", "timelineId": "out" }, { "id": "enter", "timelineId": "grow" }],
    "transitions": [{ "from": "hidden", "to": "enter", "conditions": [{ "input": "Visible", "op": "eq", "value": true }] }]
  }
}
```
<!-- /guide -->

`rivlet mcp` serves the whole format reference as the resource `rivlet://format`. In the Rivlet repository it is `docs/format.md`.

## Migrate from Lottie or Rive

```sh
rivlet inspect old.lottie                                      # what is in it, and what will be lost
rivlet migrate old.lottie -o icon.rivlet.json --interactive hover
rivlet migrate old.riv -o icon.rivlet.json                     # brings its own state machine
```

`--interactive` is `hover`, `click` or `scroll`, and only for Lottie. Read the warnings: text, images, expressions, effects, bones and meshes have no counterpart. Then compare a filmstrip with the original at the same times, and repair by hand what the warnings point to. Tell the user what was left out.

## Put it on a page

React and Next.js. `rivlet-web/react` is a client module already, so it can be used straight from a server component:

```tsx
import { Rivlet } from "rivlet-web/react";
import icon from "./icon.rivlet.json";

<Rivlet data={icon} className="size-24" aria-label="Like" />
```

- Hover and clicks work by themselves when the file has `isHovered` and `clickTrigger`. `hoverTarget={ref}` lets a whole card set the hover.
- `playWhenVisible` waits for the scroll and sets `Visible`.
- `inputs={{ isPlaying }}` sets inputs from state. A `ref` has `fire(name)`, `setBool`, `setNumber`, `play` and `pause`.
- Leave out `aria-label` when it is only decoration.
- If the bundler does not copy the wasm file, import from `rivlet-web/react/inline`.

HTML, with `import "rivlet-web/element"` in a bundler, or `dist/rivlet.js` of the package as a module script:

```html
<rivlet-player src="/icon.rivlet.json" hover-target=".card" aria-label="Like"></rivlet-player>
```

For a page or a picture without any code: `rivlet export icon.rivlet.json -o icon.html`, or `-o icon.svg --time-ms 450 --hover`.
