# rivlet-migrate

Turns Lottie (`.json`, `.lottie`) and Rive (`.riv`) files into `.rivlet.json`. It needs nothing but `node:zlib`. The package is TypeScript source: Bun runs it as it is, and for Node it has to be bundled.

```ts
import { migrate, inspectRive } from "rivlet-migrate";

const { document, sourceFormat, warnings, stats } = migrate(bytes);
```

`migrate` takes bytes, JSON text or a parsed Lottie animation, and finds out which format it is. It throws only when nothing can be read. Whatever has no place in the format is left out, and `warnings` says what and where:

```json
{ "code": "lottie-expression", "message": "Expressions do not run; …", "path": "layer \"Hand\" > ks.r" }
```

`inspectRive(bytes)` lists what is in a `.riv` file, and what of it is supported, without migrating it.

## Options

| | |
|---|---|
| `name` | Name of the document. |
| `interactive` | Lottie: `"hover"`, `"click"` or `"scroll"` adds a state machine that plays when the page says so. |
| `loop` | Lottie: whether it loops. |
| `animation` | dotLottie: id of the animation to use. |
| `artboard`, `stateMachine` | Rive: which one to use. |

## Lottie

| Becomes | |
|---|---|
| Nodes | Rectangles, ellipses, stars, polygons and paths, which can morph; fills, strokes, gradients, trims; solids; groups; parents and nulls |
| Tracks | Position (also along curves), anchor, scale, rotation, opacity, colour, stroke width, trims, outlines, with holds and cubic eases |
| Components | Compositions, with their start and speed. Time-remapped ones are written out in place |
| Clips | Masks and alpha mattes, as long as they stand still, move, turn or grow |
| State machine | That of dotLottie 2: states, segments, guards, pointer events and what happens at the end |

Not supported: text, images, expressions, effects, blend modes, 3D, dashes, repeaters, round corners and other modifiers, trimmed fills, gradients that change, and masks that change their form.

An opacity on a group is multiplied into each shape in it. Shapes that overlap in a group that fades are therefore seen through each other, which they are not in Lottie.

## Rive

Best effort: shapes, paths, paints, trims, clips, solos, nested artboards, animations, and one layer of a state machine with its inputs and listeners. What bones do is written into the outlines.

Not supported: text, images, meshes, constraints, joysticks, layouts, data binding, blend states, scripts and audio. In Rive a property stays as the last animation left it. Here it goes back to the design when the next state does not animate it, and `rive-kept-values` tells where that matters.
