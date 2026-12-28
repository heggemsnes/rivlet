// Draws the demo animations with the rasterizer in rivlet-render.wasm and with Canvas 2D in a real
// browser, and compares every pixel. Usage: bun scripts/test-render.mjs   (RIVLET_BROWSER=firefox or webkit)
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { browserName, launch } from "./browser.mjs";
import { open } from "./harness.mjs";

/** How far a colour channel may be off, of 255, on average over a frame. */
const LIMIT = 0.5;
const SIZE = 360;

const animations = new URL("../demo/animations/", import.meta.url);
const { Player } = open("rivlet-render.wasm");
const browser = await launch();
const page = await browser.newPage();
const source = readFileSync(new URL("../packages/rivlet/dist/rv2d.js", import.meta.url)).toString("base64");
await page.evaluate(async (code) => { window.rv2d = await import(`data:text/javascript;base64,${code}`); }, source);

/** The same frame as Canvas draws it. */
const canvas = async (commands, width, height, sx, sy) => Buffer.from(await page.evaluate(([text, w, h, x, y]) => {
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const ctx = Object.assign(document.createElement("canvas"), { width: w, height: h }).getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.scale(x, y);
  window.rv2d.draw(ctx, bytes.buffer, 0, bytes.length);
  const { data } = ctx.getImageData(0, 0, w, h);
  let out = "";
  for (let i = 0; i < data.length; i += 0x8000) out += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(out);
}, [Buffer.from(commands).toString("base64"), width, height, sx, sy]), "base64");

let worst = 0;
let frames = 0;
try {
  for (const file of readdirSync(animations).filter((f) => f.endsWith(".rivlet.json"))) {
    const text = readFileSync(new URL(file, animations), "utf8");
    const p = new Player(text);
    const scale = SIZE / Math.max(p.width, p.height);
    const [w, h] = [Math.round(p.width * scale), Math.round(p.height * scale)];
    const { inputs } = JSON.parse(text).stateMachine;
    const means = [];
    const compare = async () => {
      const mine = p.pixels(w, h, 0xffffffff);
      const theirs = await canvas(p.bytes(), w, h, w / p.width, h / p.height);
      let [sum, far] = [0, 0];
      for (let i = 0; i < mine.length; i++) {
        const off = Math.abs(mine[i] - theirs[i]);
        sum += off;
        if (off > 64) far++;
      }
      means.push(sum / mine.length);
      assert.ok(means.at(-1) < LIMIT, `${file} in ${p.info.state}: ${means.at(-1).toFixed(3)} of 255 off on average`);
      assert.ok(far < mine.length / 2000, `${file} in ${p.info.state}: ${far} channels are far off`);
    };
    await compare();
    // Everything the page can do to it, one after the other.
    for (const { name, type } of inputs) {
      if (type === "bool") p.bool(name, 1);
      else p.fire(name);
      for (const ms of [120, 250, 600]) { p.play(ms); await compare(); }
    }
    p.close();
    frames += means.length;
    worst = Math.max(worst, ...means);
    console.log(`ok  ${file.replace(".rivlet.json", "").padEnd(12)} ${String(means.length).padStart(2)} frames  ${Math.min(...means).toFixed(3)} to ${Math.max(...means).toFixed(3)} of 255 off`);
  }
  console.log(`${frames} frames are as in ${browserName}, at most ${worst.toFixed(3)} of 255 off on average`);
} finally {
  await browser.close();
}
