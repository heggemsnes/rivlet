// What the site consists of. The dev server and the static build both follow this list, so a page's
// relative addresses work the same in both.
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../", import.meta.url));

/** Addresses, and the files they come from. Those that end with a slash are whole folders. */
export const SITE = {
  "index.html": "demo/index.html",
  "og.png": "demo/og.png",
  "favicon.ico": "demo/favicon.ico",
  "animations/": "demo/animations/",
  "studio/": "studio/",
  // Where the Studio used to be. Old bookmarks go on.
  "editor/": "demo/editor/",
  "rivlet.js": "packages/rivlet/dist/rivlet.js",
  "rivlet-export.js": "packages/rivlet/dist/export.js",
  "rivlet-standalone.js": "packages/rivlet/dist/standalone.js",
  "rivlet-player.wasm": "packages/rivlet/dist/rivlet-player.wasm",
  "rivlet-editor.wasm": "build/rivlet-editor.wasm",
};
