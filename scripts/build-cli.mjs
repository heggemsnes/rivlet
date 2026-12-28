// Builds packages/rivlet-cli/dist/ around the wasm module that is already there. The command brings
// everything with it, so it is one script and the files it opens.
// Usage: bun scripts/build-cli.mjs (scripts/build.sh runs it after the package)
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const pkg = `${root}packages/rivlet-cli`;

execFileSync("bun", ["build", "src/cli.ts", "--target=node", "--outfile", "dist/cli.js"], { cwd: pkg, stdio: ["ignore", "ignore", "inherit"] });
chmodSync(`${pkg}/dist/cli.js`, 0o755);
// For `rivlet export` to put into pages.
for (const file of ["standalone.js", "rivlet-player.wasm"]) copyFileSync(`${root}packages/rivlet/dist/${file}`, `${pkg}/dist/${file}`);
