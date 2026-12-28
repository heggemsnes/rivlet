// Makes the PNG icons from studio/icon.svg, for systems that do not take SVG. Needs Chrome, or a
// Chromium from Playwright. Usage: bun scripts/draw-icons.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";

const root = new URL("../", import.meta.url);
const svg = readFileSync(new URL("studio/icon.svg", root), "utf8");
// Systems that cut icons to a shape want the colour all the way out, and the drawing further in.
const full = svg.replace('rx="7"', "").replace('viewBox="0 0 32 32"', 'viewBox="-3 -3 38 38" style="background:#081a33"');

const browser = await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch());
const page = await browser.newPage();
async function png(source, size) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${source}`);
  return page.screenshot({ omitBackground: true });
}
const save = (file, bytes) => writeFileSync(new URL(file, root), bytes);
save("studio/icon-192.png", await png(svg, 192));
save("studio/icon-512.png", await png(svg, 512));
save("studio/icon-maskable.png", await png(full, 512));
save("studio/apple-touch-icon.png", await png(full, 180));

// An .ico file is a short table of contents and, these days, a PNG. Browsers ask for it by
// themselves on pages that cannot name an icon, such as a JSON file in a tab.
const small = await png(svg, 32);
const head = Buffer.alloc(22);
head.writeUInt16LE(1, 2); // an icon
head.writeUInt16LE(1, 4); // one picture
head.writeUInt8(32, 6);
head.writeUInt8(32, 7);
head.writeUInt16LE(1, 10); // planes
head.writeUInt16LE(32, 12); // bits per pixel
head.writeUInt32LE(small.length, 14);
head.writeUInt32LE(22, 18);
save("demo/favicon.ico", Buffer.concat([head, small]));
await browser.close();
