# The `.rivlet.json` format, version 1

A file is one JSON object: a drawing (`nodes`), movements (`timelines`) and the rules for when each movement plays (`stateMachine`). Everything is plain text, so a file can be written by hand, compared in git and made by scripts.

```json
{
  "version": 1,
  "name": "Pulse",
  "artboard": { "width": 100, "height": 100 },
  "nodes": [
    { "id": "dot", "type": "circle", "cx": 50, "cy": 50, "r": 20, "fill": "#ffb224",
      "transform": { "pivotX": 50, "pivotY": 50 } }
  ],
  "timelines": [
    { "id": "grow", "durationMs": 400, "tracks": [
      { "nodeId": "dot", "property": "scaleX", "keyframes": [{ "t": 0, "value": 1, "ease": { "spring": { "stiffness": 200, "damping": 14 } } }, { "t": 400, "value": 1.4 }] },
      { "nodeId": "dot", "property": "scaleY", "keyframes": [{ "t": 0, "value": 1, "ease": { "spring": { "stiffness": 200, "damping": 14 } } }, { "t": 400, "value": 1.4 }] }
    ] }
  ],
  "stateMachine": {
    "inputs": [{ "name": "isHovered", "type": "bool" }],
    "initialState": "idle",
    "states": [{ "id": "idle" }, { "id": "hover", "timelineId": "grow" }],
    "transitions": [
      { "from": "idle", "to": "hover", "conditions": [{ "input": "isHovered", "op": "eq", "value": true }], "blendMs": 80 },
      { "from": "hover", "to": "idle", "conditions": [{ "input": "isHovered", "op": "eq", "value": false }], "blendMs": 250 }
    ]
  }
}
```

General rules:

- `null` means the same as leaving the field out.
- Unknown fields are ignored, and are not written back on export.
- Angles are degrees, clockwise. Times are milliseconds. y points down.
- Numbers may not be larger than 1 000 000 000 either way.
- A mistake stops the file from loading, with a message that says where it is: `node "wing": opacity must be a number`.

## Top level

| Field | Type | Default | |
|---|---|---|---|
| `version` | `1` | required | |
| `name` | text | | |
| `artboard` | `{ width, height, background? }` | required | Size above 0. `background` is a colour. |
| `nodes` | list | | Drawn in order, so the last one is on top. |
| `timelines` | list | `[]` | |
| `components` | list | `[]` | Drawings that can be used many times. See below. |
| `stateMachine` | object | | Without one, the first timeline plays. |

## Nodes

All nodes:

| Field | Type | Default | |
|---|---|---|---|
| `id` | text | required | Unique in the file. |
| `name` | text | the id | For people. |
| `type` | see below | required | |
| `visible` | bool | `true` | |
| `opacity` | 0–1 | `1` | Multiplied down through groups, shape by shape. |
| `transform` | object | | See below. |
| `fill` | see below | none | |
| `fillRule` | `"nonzero"`, `"evenodd"` | `"nonzero"` | |
| `stroke` | object | none | |
| `clipPath` | see below | none | Only what is inside it is drawn. |

| `type` | Fields |
|---|---|
| `group` | `children`: nodes, at most 48 levels deep |
| `path` | `d`: SVG path data, all commands |
| `rect` | `x`, `y`, `w`, `h`, and `rx`, `ry` for round corners (one of them is enough) |
| `circle` | `cx`, `cy`, `r` |
| `ellipse` | `cx`, `cy`, `rx`, `ry` |
| `instance` | `componentId`, `timelineId`, `timeOffsetMs`, `speed`. No fill or stroke. See Components |

**`transform`**: `x`, `y`, `rotation`, `skewX`, `scaleX`, `scaleY`, `pivotX`, `pivotY`. Scales default to 1 and the rest to 0. Rotation, skew and scale happen around the pivot, which is in the node's own coordinates:

```
translate(x, y) · translate(pivot) · rotate · skewX · scale · translate(-pivot)
```

`skewX` cannot be animated. It exists so that any matrix from an SVG file can be kept.

**Colours**: `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`, `transparent` and a few common names.

**`fill`**: a colour, `"none"`, or a gradient in the node's own coordinates:

```json
{ "type": "linearGradient", "x1": 0, "y1": 0, "x2": 0, "y2": 100,
  "stops": [{ "offset": 0, "color": "#ffb224" }, { "offset": 1, "color": "#2f6bff" }] }
{ "type": "radialGradient", "cx": 50, "cy": 50, "r": 50, "fx": 40, "fy": 30,
  "stops": [{ "offset": 0, "color": "#ffffff" }, { "offset": 1, "color": "#2f6bff" }] }
```

A radial gradient goes from the focus (`fx`, `fy`, the centre when left out) to the circle around (`cx`, `cy`), and holds its last colour outside.

**`clipPath`**: a shape in the node's own coordinates, so it moves with the node. It cuts the node and everything in it, and a clip inside another cuts further. It is path data as text, or a shape without paint:

```json
"clipPath": "M0 0H100V100H0Z"
"clipPath": { "type": "circle", "cx": 50, "cy": 50, "r": 40 }
```

The object is a `path`, `rect`, `circle` or `ellipse` with the same fields as a node, and may have a `fillRule`.

**`stroke`**:

| Field | Default | |
|---|---|---|
| `color` | required, unless there is a `gradient` | |
| `gradient` | none | Linear or radial, as for `fill`. |
| `width` | `1` | |
| `cap` | `"butt"` | or `"round"`, `"square"` |
| `join` | `"miter"` | or `"round"`, `"bevel"` |
| `trimStart`, `trimEnd` | `0`, `1` | Which part of the path is stroked, as fractions of its length. |
| `trimOffset` | `0` | Moves that part along the path. It wraps around, and a closed path has no seam. |

Trimming only affects the stroke, never the fill. All subpaths count as one length. Animate `trimEnd` from 0 to 1 to draw a line.

## Components

A component is a drawing with timelines of its own, and an `instance` is a node that shows it. A component can be shown many times, each at its own pace, while the document's timelines move the instances around.

```json
"components": [
  { "id": "star", "name": "Star", "width": 40, "height": 40, "nodes": [ … ],
    "timelines": [{ "id": "twinkle", "durationMs": 1200, "loop": "loop", "tracks": [ … ] }] }
],
"nodes": [
  { "id": "star-1", "type": "instance", "componentId": "star" },
  { "id": "star-2", "type": "instance", "componentId": "star", "timeOffsetMs": 400, "speed": 0.5,
    "transform": { "x": 80, "y": 20 } }
]
```

| Field of an instance | Default | |
|---|---|---|
| `componentId` | required | |
| `timelineId` | the component's first | Which of the component's timelines plays. |
| `timeOffsetMs` | `0` | How far into it the instance starts. May be negative. |
| `speed` | `1` | 0 stands still. |

`transform`, `opacity`, `visible` and `clipPath` work as on any node. Ids of nodes and timelines only need to be unique within their component. `width` and `height` say how large the drawing is meant to be; they do not cut it.

A component may use those listed **before** it, so none can contain itself. At most 8 are drawn inside each other, and a document may not come to more than 20 000 nodes with every instance counted.

The clock of an instance starts when the document does, and goes on through every state: a loop in a component does not jump when the state changes.

## Timelines

| Field | Default | |
|---|---|---|
| `id` | required | Unique. |
| `name` | the id | |
| `durationMs` | required | Above 0. |
| `loop` | `"once"` | or `"loop"`, `"pingpong"`. `once` stays at the end. |
| `tracks` | `[]` | `{ nodeId, property, keyframes }` |

A track moves one property of one node: `x`, `y`, `rotation`, `scaleX`, `scaleY`, `opacity`, `fillColor`, `strokeColor`, `strokeWidth`, `trimStart`, `trimEnd`, `trimOffset` or `d`. Two tracks in a timeline cannot move the same one. `fillColor` and `strokeColor` do not work on a gradient, and the stroke and trim properties need a node with a `stroke`.

**Morphing**: `d` turns the path of a `path` node into another, with path data as each keyframe's value. Subpaths are paired in order. Where one has fewer pieces, its pieces are split until there are equally many, which does not change how it looks, so any shape can become any other. The result is best when both start at about the same place and go the same way around. When two keyframes have different numbers of subpaths there is nothing to pair, and the first holds until the next. Easing, springs and blends between states work as for any other property.

Values replace what the node has; they are not added to it. Whatever a timeline has no track for stays as drawn.

A keyframe is `{ t, value, ease? }`, in order of `t`. Before the first and after the last, their values hold. `ease` is about the way from this keyframe **to the next**:

| `ease` | |
|---|---|
| `"linear"` | Default. |
| `"hold"` | Stays, then jumps at the next keyframe. |
| `{ "cubicBezier": [x1, y1, x2, y2] }` | As in CSS. |
| `{ "spring": { "stiffness", "damping" } }` | A spring with mass 1 let go at this keyframe. It runs in real time, and what is left of the swing is evened out so that the next keyframe is met exactly. |

## State machine

- **`inputs`**: `{ name, type, default? }`. `type` is `bool`, `number` or `trigger`. A trigger has no default.
- **`initialState`**: the id of a state.
- **`states`**: `{ id, name?, timelineId?, speed? }`. Without a timeline the drawing is shown as drawn. `speed` is above 0, default 1.
- **`transitions`**: `{ from, to, conditions?, blendMs?, exitTime? }`. `from` can be `"*"` for any other state.
- **`listeners`**: `{ targetNodeId?, event, action }`.

**Conditions** are `{ input, op, value }`, and all of them must hold:

| Input | `op` |
|---|---|
| `bool` | `eq`, `neq` |
| `number` | `eq`, `neq`, `gt`, `lt`, `gte`, `lte` |
| `trigger` | `triggered` (no `value`) |

**Which transition fires**: the first in the file that is ready, with the state's own before those from `"*"`. One frame can pass through several states.

**`exitTime`** is how much of the state's timeline must have played first, as a fraction of its length. 1 is the end, and 2.5 is halfway through the third round of a loop. Time past the exit carries over into the next state, so the frame rate does not matter.

**`blendMs`** fades from what is on the screen, not from where the old state would have been. A transition can therefore interrupt another one without a jump.

**Triggers** last until a transition uses them, or until the next frame is over.

**Listeners**: `event` is `pointerEnter`, `pointerLeave`, `pointerDown` or `pointerUp`. Without `targetNodeId` it is about the whole artboard. `action` is one of:

```json
{ "setBool": { "input": "isHovered", "value": true } }
{ "setNumber": { "input": "level", "value": 3 } }
{ "fireTrigger": { "input": "poke" } }
```

A filled shape is hit inside its outline, and a shape with only a stroke is hit inside its bounding box. What a clip path hides is not hit.

## `isHovered`, `clickTrigger` and `Visible`

A player on a web page looks for three inputs by name. Hovering sets the bool `isHovered`, a click fires the trigger `clickTrigger`, and scrolling into view sets the bool `Visible` when the page asks for that. An input that a listener in the file drives is left to the listener.

# `RV2D`, the draw commands

`rivlet_render` writes one frame as little-endian 32-bit words. Read it with one `Uint32Array` and one `Float32Array` over the same memory. f = 32-bit float, u = unsigned integer.

Header: `0x44325652` ("RV2D"), version `2`, artboard width (f), artboard height (f). Then commands:

| Code | Command | Words after it |
|---|---|---|
| 1 | save | |
| 2 | restore | |
| 3 | transform (multiplied onto the current one) | a b c d e f (f) |
| 4 | alpha | alpha (f) |
| 5 | begin path | |
| 6 | move to | x y (f) |
| 7 | line to | x y (f) |
| 8 | quadratic to | cx cy x y (f) |
| 9 | cubic to | c1x c1y c2x c2y x y (f) |
| 10 | close path | |
| 11 | fill colour | `0xRRGGBBAA` (u) |
| 12 | stroke colour | `0xRRGGBBAA` (u) |
| 13 | linear gradient as fill | id (u), x0 y0 x1 y1 (f), n (u), then n × [offset (f), `0xRRGGBBAA` (u)] |
| 14 | line style | width (f), cap (u: butt, round, square), join (u: miter, round, bevel) |
| 15 | fill | rule (u: 0 nonzero, 1 evenodd) |
| 16 | stroke | |
| 17 | radial gradient as fill | id (u), cx cy r fx fy (f), n (u), then n × [offset (f), `0xRRGGBBAA` (u)] |
| 18 | the gradient just given is for the stroke instead | |
| 19 | clip to the current path, until the next restore | rule (u: 0 nonzero, 1 evenodd) |

Everything a shape needs is written for each shape, so nothing depends on what was drawn before it. A gradient's id is the same in every frame of a document and its contents never change, so a host can keep it.
