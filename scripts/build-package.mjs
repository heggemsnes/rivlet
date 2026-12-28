// Builds packages/rivlet/dist/ from its TypeScript and the wasm module that is already there.
// Usage: bun scripts/build-package.mjs (scripts/build.sh runs it after the wasm modules)
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const pkg = `${root}packages/rivlet`;
const dist = `${pkg}/dist`;
const run = (command, ...args) => execFileSync(command, args, { cwd: root, stdio: ["ignore", "ignore", "inherit"] });

const wasm = readFileSync(`${dist}/rivlet-player.wasm`);
for (const file of readdirSync(dist)) if (file !== "rivlet-player.wasm") rmSync(`${dist}/${file}`);

// Readable modules and their types, for bundlers.
run(`${root}node_modules/.bin/tsc`, "-p", pkg);
for (const only of ["bundle.d.ts", "bundle.js", "standalone.d.ts"]) rmSync(`${dist}/${only}`);

const inline = `${dist}/wasm-inline.js`;
const text = readFileSync(inline, "utf8");
if (!text.includes("__RIVLET_WASM__")) throw new Error("nowhere to put the wasm module in wasm-inline.js");
writeFileSync(inline, text.replace("__RIVLET_WASM__", wasm.toString("base64")));

// Single files, for pages that load them as they are.
const bundle = (entry, out) => run("bun", "build", `${pkg}/src/${entry}`, "--minify", "--target", "browser", "--outfile", `${dist}/${out}`);
bundle("bundle.ts", "rivlet.js");
bundle("standalone.ts", "standalone.js");
bundle("export.ts", "export.js");

// Compile rivlet-migrate to Node-compatible ESM + types.
const migrate = `${root}packages/rivlet-migrate`;
rmSync(`${migrate}/dist`, { recursive: true, force: true });
run(`${root}node_modules/.bin/tsc`, "-p", `${migrate}/tsconfig.build.json`);
