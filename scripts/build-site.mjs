// Builds the demo and Rivlet Studio as a static folder. All addresses in it are relative, so it works
// on any host and in any folder there. Usage: bun scripts/build-site.mjs [folder]   (dist-site)
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { root, SITE } from "./site.mjs";

const out = resolve(root, process.argv[2] ?? "dist-site");
const missing = Object.values(SITE).filter((from) => !existsSync(root + from));
if (missing.length) {
  console.error(`Run scripts/build.sh first. Missing: ${missing.join(", ")}`);
  process.exit(1);
}
// Only ever empties a folder that this script has made.
if (existsSync(out) && readdirSync(out).length && !existsSync(join(out, ".rivlet-site"))) {
  console.error(`${out} has something else in it.`);
  process.exit(1);
}
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
writeFileSync(join(out, ".rivlet-site"), "Made by scripts/build-site.mjs\n");
for (const [to, from] of Object.entries(SITE)) {
  mkdirSync(dirname(join(out, to)), { recursive: true });
  cpSync(root + from, join(out, to), { recursive: true, filter: (file) => !file.endsWith(".DS_Store") });
}
const files = readdirSync(out, { recursive: true }).map((f) => join(out, f)).filter((f) => statSync(f).isFile());
console.log(`${out}: ${files.length} files, ${(files.reduce((sum, f) => sum + statSync(f).size, 0) / 1000).toFixed(0)} kB`);
