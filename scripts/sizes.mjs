// Prints what a page downloads, and fails if a wasm module needs anything from its host.
// Usage: bun scripts/sizes.mjs
import { existsSync, readFileSync } from "node:fs";
import { brotliCompressSync, gzipSync } from "node:zlib";

const root = new URL("../", import.meta.url);
const dist = "packages/rivlet/dist/";
const kb = (n) => `${(n / 1000).toFixed(1)} kB`.padStart(9);

/** An entry, and every file of ours that it imports. */
function withImports(entry, seen = new Map()) {
  if (seen.has(entry)) return seen;
  const text = readFileSync(new URL(dist + entry, root), "utf8");
  seen.set(entry, text);
  for (const [, file] of text.matchAll(/(?:from|import) ?"\.\/([\w-]+\.js)"/g)) withImports(file, seen);
  return seen;
}

function row(label, bytes, more = "") {
  console.log(`${label.padEnd(26)} raw ${kb(bytes.length)}  gzip ${kb(gzipSync(bytes, { level: 9 }).length)}  brotli ${kb(brotliCompressSync(bytes).length)}${more}`);
}

for (const file of [`${dist}rivlet-player.wasm`, "build/rivlet-editor.wasm", "packages/rivlet-cli/dist/rivlet-render.wasm"]) {
  const bytes = readFileSync(new URL(file, root));
  const module = new WebAssembly.Module(bytes);
  const imports = WebAssembly.Module.imports(module).length;
  row(file.split("/").at(-1), bytes, `  imports ${imports}  exports ${WebAssembly.Module.exports(module).length}`);
  if (imports > 0) process.exitCode = 1;
}
for (const file of ["rivlet.js", "standalone.js", "export.js"]) if (existsSync(new URL(dist + file, root))) row(`${file} (one file)`, readFileSync(new URL(dist + file, root)));
for (const [name, entry] of [["rivlet-web", "index"], ["rivlet-web/inline", "inline"], ["rivlet-web/react", "react"], ["rivlet-web/react/inline", "react-inline"], ["rivlet-web/element", "element"]]) {
  row(`${name}, not minified`, Buffer.from([...withImports(`${entry}.js`).values()].join("\n")));
}
row("rivlet-cli (cli.js)", readFileSync(new URL("packages/rivlet-cli/dist/cli.js", root)));
