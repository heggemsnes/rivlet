import { provideWasm } from "./engine.js";

// The build puts the module here. See scripts/build-package.mjs.
provideWasm(() => "data:application/wasm;base64,__RIVLET_WASM__", true);
