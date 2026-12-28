// Generates demo/og.png (1200x630 Open Graph / Twitter Card) and docs/preview.gif (README preview).
// Usage: bun scripts/draw-social.mjs
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { startServer } from "./browser.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const cli = `${root}packages/rivlet-cli/dist/cli.js`;
const tmp = "/tmp/rivlet-social";
rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });

// 1. Render crisp 480px PNG stills of 4 real animations using rivlet-render.wasm
const renderStill = (name, out, extra = []) => {
  execFileSync("node", [cli, "render", `${root}demo/animations/${name}.rivlet.json`, "--size", "480", "--bg", "transparent", "-o", out, ...extra], { stdio: "inherit" });
  return `data:image/png;base64,${readFileSync(out).toString("base64")}`;
};

const sparkImg = renderStill("spark", `${tmp}/spark.png`, ["--times", "420", "--hover"]);
const compassImg = renderStill("compass", `${tmp}/compass.png`, ["--times", "360", "--hover"]);
const orbImg = renderStill("theme-orb", `${tmp}/orb.png`, ["--times", "900", "--bool", "isDark=true"]);
const planeImg = renderStill("paper-plane", `${tmp}/plane.png`, ["--times", "320", "--hover"]);

const browser = await chromium.launch({ channel: "chrome" });

// 2. Compose 1200x630 og.png in Chrome
{
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 2 });
  await page.setContent(`<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; }
  body {
    width: 1200px; height: 630px; overflow: hidden;
    background: #0b3b3c;
    color: #f9faf6;
    font-family: "Helvetica Neue", Helvetica, Arial, sans-serif;
    -webkit-font-smoothing: antialiased;
    display: grid;
    grid-template-columns: 1.15fr 0.85fr;
    padding: 58px 64px;
    gap: 44px;
    position: relative;
  }
  .glow {
    position: absolute; inset: 0; pointer-events: none;
    background:
      radial-gradient(640px 420px at 82% 28%, rgba(255, 81, 38, 0.20), transparent 65%),
      radial-gradient(520px 380px at 72% 82%, rgba(255, 194, 58, 0.14), transparent 65%);
  }
  .left {
    position: relative; z-index: 1;
    display: flex; flex-direction: column; justify-content: space-between;
  }
  .brand {
    display: inline-flex; align-items: center; gap: 12px;
    font-size: 22px; font-weight: 600; letter-spacing: -0.02em; color: #f9faf6;
  }
  .dot {
    width: 14px; height: 14px; border-radius: 999px; background: #ff5126;
    box-shadow: 0 0 0 5px rgba(255, 81, 38, 0.22);
  }
  h1 {
    font-size: 74px; line-height: 0.96; letter-spacing: -0.045em; font-weight: 600;
    margin: 22px 0 20px;
  }
  h1 span { color: #ffc23a; }
  .sub {
    font-size: 23px; line-height: 1.38; color: #bcd8d2; max-width: 540px;
  }
  .pills {
    display: flex; flex-wrap: wrap; gap: 10px;
  }
  .pill {
    font: 600 15px/1 ui-monospace, SFMono-Regular, Menlo, monospace;
    padding: 10px 15px; border-radius: 999px;
    background: rgba(249, 250, 246, 0.08);
    border: 1px solid rgba(249, 250, 246, 0.16);
    color: #eef1ec;
  }
  .pill.accent {
    background: #ff5126; border-color: #ff5126; color: #fff;
  }
  .right {
    position: relative; z-index: 1;
    display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr;
    gap: 16px;
  }
  .tile {
    border-radius: 22px;
    display: grid; place-items: center; padding: 14px;
    border: 1px solid rgba(255, 255, 255, 0.10);
    overflow: hidden;
  }
  .tile img { width: 100%; height: 100%; object-fit: contain; display: block; }
  .t1 { background: #0b3b3c; }
  .t2 { background: #d9e3dc; }
  .t3 { background: #b5e2d6; }
  .t4 { background: #06292b; }
</style>
</head>
<body>
  <div class="glow"></div>
  <div class="left">
    <div class="brand"><span class="dot"></span>rivlet.dev</div>
    <div>
      <h1>Vector motion,<br><span>open format</span></h1>
      <p class="sub">Interactive vector animations in plain JSON, played by a 50 kB Blood WebAssembly engine.</p>
    </div>
    <div class="pills">
      <span class="pill accent">49.6 kB WASM</span>
      <span class="pill">0 imports</span>
      <span class="pill">Browser Studio</span>
      <span class="pill">MIT</span>
    </div>
  </div>
  <div class="right">
    <div class="tile t1"><img src="${sparkImg}" alt=""></div>
    <div class="tile t2"><img src="${compassImg}" alt=""></div>
    <div class="tile t3"><img src="${planeImg}" alt=""></div>
    <div class="tile t4"><img src="${orbImg}" alt=""></div>
  </div>
</body>
</html>`);
  await page.waitForTimeout(100);
  await page.screenshot({ path: `${root}demo/og.png`, type: "png" });
  await page.close();
}

// 3. Record crisp looping README preview GIF (900x480, 15fps, 5.2s = 78 frames) showing live Rivlet cards!
{
  const server = await startServer();
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 480 }, deviceScaleFactor: 1 });
    await page.goto(`${server.address}/`);
    await page.waitForFunction(() => document.querySelectorAll("rivlet-player").length === 8);
    // Inject a clean compact 3-card showcase stage directly on the same origin so all 3 real players run smoothly
    await page.setContent(`<!doctype html>
<html>
<head>
<meta charset="utf-8">
<script type="module" src="${server.address}/rivlet.js"></script>
<style>
  * { box-sizing: border-box; margin: 0; }
  body {
    width: 900px; height: 480px; overflow: hidden;
    background: #eef1ec; color: #14211f;
    font-family: "Helvetica Neue", Helvetica, Arial, sans-serif;
    padding: 24px;
    display: grid; grid-template-rows: auto 1fr; gap: 18px;
  }
  header {
    display: flex; justify-content: space-between; align-items: center;
  }
  .title { font-size: 20px; font-weight: 600; letter-spacing: -0.02em; display: flex; align-items: center; gap: 10px; }
  .dot { width: 10px; height: 10px; border-radius: 50%; background: #ff5126; }
  .meta { font: 500 13px ui-monospace, SFMono-Regular, Menlo, monospace; color: #4b5b57; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; min-height: 0; }
  .card {
    border-radius: 18px; padding: 14px 16px 16px;
    display: flex; flex-direction: column; justify-content: space-between;
    transition: background-color 420ms ease, color 320ms ease;
  }
  .stage { flex: 1; min-height: 0; display: grid; place-items: center; }
  rivlet-player { width: 100%; height: 100%; }
  .foot { display: flex; justify-content: space-between; align-items: center; padding-top: 8px; }
  .name { font-size: 15px; font-weight: 600; letter-spacing: -0.01em; }
  .pill {
    font: 600 12px/1 ui-monospace, SFMono-Regular, Menlo, monospace;
    padding: 5px 9px; border-radius: 999px;
    background: rgba(20, 33, 31, 0.10);
  }
  #c-spark { background: #0b3b3c; color: #fff; }
  #c-spark .pill { background: rgba(255, 255, 255, 0.14); color: #ffc23a; }
  #c-orb { background: #ffe6ab; color: #14211f; }
  #c-orb.dark { background: #06292b; color: #fff; }
  #c-orb.dark .pill { background: rgba(255, 255, 255, 0.14); color: #ffe6ab; }
  #c-plane { background: #b5e2d6; color: #14211f; }
</style>
</head>
<body>
  <header>
    <div class="title"><span class="dot"></span>rivlet.dev</div>
    <div class="meta">49.6 kB WASM · 0 imports · open JSON</div>
  </header>
  <div class="grid">
    <article class="card" id="c-spark">
      <div class="stage"><rivlet-player id="p-spark" src="${server.address}/animations/spark.rivlet.json"></rivlet-player></div>
      <div class="foot"><span class="name">Spark</span><span class="pill" id="s-spark">idle</span></div>
    </article>
    <article class="card" id="c-orb">
      <div class="stage"><rivlet-player id="p-orb" src="${server.address}/animations/theme-orb.rivlet.json"></rivlet-player></div>
      <div class="foot"><span class="name">Theme orb</span><span class="pill" id="s-orb">day</span></div>
    </article>
    <article class="card" id="c-plane">
      <div class="stage"><rivlet-player id="p-plane" src="${server.address}/animations/paper-plane.rivlet.json"></rivlet-player></div>
      <div class="foot"><span class="name">Paper plane</span><span class="pill" id="s-plane">idle</span></div>
    </article>
  </div>
</body>
</html>`);
    await page.waitForFunction(async () => {
      await customElements.whenDefined("rivlet-player");
      const ps = [...document.querySelectorAll("rivlet-player")];
      return ps.length === 3 && ps.every((p) => p.info);
    }, null, { timeout: 10000 });

    const framesDir = `${tmp}/gif-frames`;
    mkdirSync(framesDir, { recursive: true });
    const fps = 15;
    const totalFrames = 75; // 5.0 seconds smooth loop
    const stepMs = 1000 / fps;

    for (let f = 0; f < totalFrames; f++) {
      // Choreograph interactions cleanly across the 5-second loop
      if (f === 6) await page.evaluate(() => document.getElementById("p-spark").setBool("isHovered", true));
      if (f === 18) await page.evaluate(() => document.getElementById("p-spark").fire("clickTrigger"));
      if (f === 15) await page.evaluate(() => {
        document.getElementById("p-orb").setBool("isDark", true);
        document.getElementById("c-orb").classList.add("dark");
      });
      if (f === 24) await page.evaluate(() => document.getElementById("p-plane").setBool("isHovered", true));
      if (f === 32) await page.evaluate(() => document.getElementById("p-plane").fire("clickTrigger"));
      if (f === 48) await page.evaluate(() => {
        document.getElementById("p-spark").setBool("isHovered", false);
        document.getElementById("p-orb").setBool("isDark", false);
        document.getElementById("c-orb").classList.remove("dark");
        document.getElementById("p-plane").setBool("isHovered", false);
      });

      await page.evaluate(() => {
        for (const [p, s] of [["p-spark", "s-spark"], ["p-orb", "s-orb"], ["p-plane", "s-plane"]]) {
          const el = document.getElementById(p);
          if (el?.info) document.getElementById(s).textContent = el.info.state;
        }
      });

      await page.screenshot({ path: `${framesDir}/f-${String(f).padStart(3, "0")}.png` });
      await page.waitForTimeout(stepMs);
    }

    const palette = `${tmp}/palette.png`;
    execFileSync("ffmpeg", ["-y", "-framerate", String(fps), "-i", `${framesDir}/f-%03d.png`, "-vf", "palettegen=max_colors=128:stats_mode=diff", palette], { stdio: "ignore" });
    execFileSync("ffmpeg", ["-y", "-framerate", String(fps), "-i", `${framesDir}/f-%03d.png`, "-i", palette, "-lavfi", "paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle", `${root}docs/preview.gif`], { stdio: "ignore" });
    await page.close();
  } finally {
    server.stop();
  }
}

await browser.close();
rmSync(tmp, { recursive: true, force: true });
console.log(`og.png: ${(statSync(`${root}demo/og.png`).size / 1024).toFixed(1)} kB`);
console.log(`preview.gif: ${(statSync(`${root}docs/preview.gif`).size / 1024).toFixed(1)} kB`);
