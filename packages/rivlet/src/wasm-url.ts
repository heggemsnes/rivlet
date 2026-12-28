import { provideWasm } from "./engine.js";

// Written like this, bundlers find the file and copy it along.
provideWasm(() => new URL("./rivlet-player.wasm", import.meta.url), false);
