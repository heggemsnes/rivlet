# rivlet-web

Interactive vector animations for the web. A drawing, its timelines and a state machine lie in one readable JSON file, and a small WebAssembly engine plays it on a `<canvas>`. When something interrupts a movement, the next one continues from what is on the screen.

No dependencies. React is optional.

```sh
npm install rivlet-web
```

Make and edit the files in Rivlet Studio, which is in the project's repository, or by hand: the format is plain JSON.

## React

```tsx
import { useRef } from "react";
import { Rivlet } from "rivlet-web/react";
import animation from "./compass.rivlet.json";

export function Card() {
  const card = useRef<HTMLElement>(null);

  return (
    <article ref={card}>
      <Rivlet data={animation} hoverTarget={card} />
      <h2>Hovering anywhere on the card plays it</h2>
    </article>
  );
}
```

The wasm file comes along by itself in bundlers that understand `new URL("…", import.meta.url)`, such as Vite, webpack 5 and Next.js. For other setups, import from `rivlet-web/react/inline`, which has the engine inside.

| Prop | Default | |
|---|---|---|
| `data` | | The document, as an imported JSON file or as text. Keep it the same object between renders. |
| `src` | | Or the address of a file. |
| `autoInteract` | `true` | Hovering sets `isHovered` and a click fires `clickTrigger`, if the file has those inputs. |
| `hoverTarget` | the canvas | A ref to the element that sets `isHovered`. |
| `inputs` | | `{ level: 3, isHovered: true }`. An input named here is not driven by the pointer. |
| `playWhenVisible` | `false` | Waits until it scrolls into view. |
| `visibleInput` | `"Visible"` | The bool that is then set. Without it in the file, the first frame is held until then. |
| `visibleDelay` | `0` | Milliseconds to wait once it is in view. |
| `visibleThreshold` | `0.1` | How much of it must be in view, from 0 to 1. |
| `fit` | `"contain"` | Or `"cover"`, `"fill"`. |
| `alignment` | `"center"` | Or `"topLeft"`, `"bottomCenter"` and so on. |
| `autoplay` | `true` | With `false` it shows the first frame and waits for `play()`. |
| `reducedMotion` | `"auto"` | Jumps to the resting pose for people who prefer less motion. `"ignore"` plays anyway. |
| `onLoad`, `onError` | | `onError` gets the error. Without it, errors go to the console. |
| `onStateChange` | | Gets the id of each state, the first one included. |

`className`, `style`, `aria-label` and everything else go on the `<canvas>`. Without a label it is hidden from screen readers, as decoration.

A ref drives it from code:

```tsx
import { useRef } from "react";
import { Rivlet, type RivletHandle } from "rivlet-web/react";
import animation from "./bell.rivlet.json";

export function Reminder() {
  const rivlet = useRef<RivletHandle>(null);

  return (
    <>
      <Rivlet ref={rivlet} data={animation} aria-label="A bell" />
      <button onClick={() => rivlet.current?.fire("clickTrigger")}>Ring</button>
    </>
  );
}
```

The handle has `fire(name)`, `setBool(name, value)`, `setNumber(name, value)`, `play()`, `pause()` and `info`. Calls made before the file has loaded wait for it.

## Web component

With a bundler, `import "rivlet-web/element"`. Without one:

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/rivlet-web@0.1/dist/rivlet.js"></script>

<article class="card">
  <rivlet-player src="compass.rivlet.json" hover-target=".card"></rivlet-player>
</article>
```

Attributes: `src`, `fit`, `alignment`, `autoplay`, `auto-interact`, `hover-target`, `play-when-visible`, `visible-input`, `visible-delay`, `visible-threshold`, `reduced-motion` and `aria-label`. Turn off what is on by default with `"false"`, as in `autoplay="false"`.

The element has the methods of the React handle, and the properties `data` and `player`. It sends the events `load`, `statechange` (the state's id in `detail`) and `error` (the error in `detail`).

## Without a framework

```ts
import { RivletPlayer } from "rivlet-web";

const player = new RivletPlayer({
  canvas: document.querySelector("canvas")!,
  src: "/compass.rivlet.json",
});
await player.ready;
player.setBool("isHovered", true);
```

It takes the same options as the React component. Call `player.destroy()` when the canvas goes away.

## Export

`rivlet-web/export` makes files of an animation, in the browser or on a server:

- `standaloneHtml({ document, script, wasm })` gives one HTML page that needs nothing else. `script` is the source of `rivlet-web/standalone` and `wasm` the bytes of `rivlet-web/wasm`.
- `frameToSvg(frame)` gives an SVG of one frame of draw commands.

## Entries

| Import | |
|---|---|
| `rivlet-web` | `RivletPlayer`, `loadEngine`, `setWasmUrl` |
| `rivlet-web/react` | `<Rivlet>` |
| `rivlet-web/element` | `<rivlet-player>` |
| `rivlet-web/inline`, `rivlet-web/react/inline` | The same with the engine inside, about a third larger than the wasm file |
| `rivlet-web/export` | `standaloneHtml`, `frameToSvg` |
| `rivlet-web/wasm` | The engine as a file. `setWasmUrl(url)` says where you serve it from. |

The engine is about 50 kB with Brotli and is loaded once per page. The JavaScript is 7 to 8 kB with Brotli, before your bundler minifies it.

MIT
