"use client";

import "./wasm-inline.js";
// By name: Next.js does not take `export *` from a client module.
export { Rivlet, type RivletHandle, type RivletProps } from "./component.js";
export type { RivletDocument } from "./document.js";
export { loadEngine, setWasmUrl } from "./engine.js";
export type { RivletInfo, RivletInputs, RivletPlayer } from "./player.js";
export type { RivletAlignment, RivletFit } from "./rv2d.js";
