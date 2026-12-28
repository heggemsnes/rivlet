// Makes a standalone file of an animation, as the Studio's Export menu does.
// Usage: bun scripts/export.mjs <file.rivlet.json> <out.html | out.svg> [--time-ms N] [--hover]
//   out.html  a page that plays it, with nothing beside it
//   out.svg   one frame: how it looks N ms after the start, with the pointer over it if --hover
import { readFileSync, writeFileSync } from "node:fs";
import { frameToSvg, standaloneHtml } from "../packages/rivlet/dist/export.js";
import { open } from "./harness.mjs";

const dist = (name) => readFileSync(new URL(`../packages/rivlet/dist/${name}`, import.meta.url));
const args = process.argv.slice(2);
const at = args.indexOf("--time-ms");
const time = at < 0 ? 0 : Number(args.splice(at, 2)[1]);
const hover = args.includes("--hover");
const [from, to] = args.filter((a) => a !== "--hover");
if (!from || !/\.(html|svg)$/.test(to ?? "") || !(time >= 0)) {
  console.error("Usage: scripts/export.mjs <file.rivlet.json> <out.html | out.svg> [--time-ms N] [--hover]");
  process.exit(2);
}

const text = readFileSync(from, "utf8");
const player = new (open("rivlet-player.wasm").Player)(text);
if (!player.ok) {
  console.error(`${from}: ${player.text}`);
  process.exit(1);
}
if (to.endsWith(".html")) {
  writeFileSync(to, standaloneHtml({ document: text, script: dist("standalone.js").toString(), wasm: dist("rivlet-player.wasm") }));
} else {
  const inputs = JSON.parse(text).stateMachine?.inputs ?? [];
  if (hover && inputs.some((i) => i.name === "isHovered")) player.bool("isHovered", 1);
  // Without that input it may still listen for the pointer itself.
  else if (hover) player.pointer(0, player.width / 2, player.height / 2);
  player.play(time);
  writeFileSync(to, frameToSvg(player.bytes(), { title: JSON.parse(text).name }));
}
console.log(to);
