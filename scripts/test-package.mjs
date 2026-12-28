// Uses the built package as a page would: compiled with TypeScript, rendered on a server, and played
// in a real browser through React, the element and the plain player.
// Usage: bun scripts/test-package.mjs [part of a test's name]   (RIVLET_BROWSER=firefox or webkit)
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { promisify } from "node:util";
import { browserName, launch, runAll, startServer, watch } from "./browser.mjs";
import { root } from "./site.mjs";

const run = promisify(execFile);
const here = `${root}scripts/test-package`;
const dir = `${root}target/package-test-${browserName}`;
const chromium = browserName === "chrome";

// ── The page in a folder of its own ─────────────────────────────────────────────────────────────

rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
cpSync(`${root}packages/rivlet/dist`, `${dir}/dist`, { recursive: true });
cpSync(`${root}demo/animations`, `${dir}/animations`, { recursive: true });
cpSync(`${here}/element.html`, `${dir}/element.html`);
// What bundlers do when they see `new URL("./rivlet-player.wasm", import.meta.url)`.
cpSync(`${root}packages/rivlet/dist/rivlet-player.wasm`, `${dir}/rivlet-player.wasm`);
await Promise.all(["react", "react-inline"].map((name) => {
  writeFileSync(`${dir}/${name}.html`, `<!doctype html><html lang="en"><meta charset="utf-8"><title>${name}</title><link rel="icon" href="data:,"><div id="root"></div><script type="module" src="${name}.js"></script></html>\n`);
  return run("bun", ["build", `${here}/${name}.tsx`, "--target", "browser", "--outfile", `${dir}/${name}.js`]);
}));

let site;
let browser;

async function open(page, options) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 3000 }, ...options });
  const it = await context.newPage();
  const errors = [];
  watch(it, errors);
  const asked = [];
  it.on("request", (r) => asked.push(r.url()));
  await it.goto(`${site}/${page}.html`);
  const until = (test, arg) => it.waitForFunction(test, arg, { timeout: 5000 });
  return {
    page: it, asked, until,
    async close() {
      assert.deepEqual(errors, [], "no errors in the console");
      await context.close();
    },
  };
}

const state = (name, wanted) => [([n, w]) => window.hooks.handles[n]?.info?.state === w, [name, wanted]];
const input = (page, name, which) => page.evaluate(([n, i]) => window.hooks.handles[n].info.inputs[i], [name, which]);

// ── Tests ───────────────────────────────────────────────────────────────────────────────────────

const tests = {
  async "types: every entry compiles"() {
    await run("node", [`${root}node_modules/typescript/bin/tsc`, "-p", here]).catch((error) => assert.fail(error.stdout));
  },

  async "a server can import and render it"() {
    const script = `
      import "rivlet-web"; import "rivlet-web/inline"; import "rivlet-web/element"; import "rivlet-web/export";
      import { renderToString } from "react-dom/server"; import { createElement } from "react";
      import { Rivlet } from "rivlet-web/react"; import { Rivlet as Inline } from "rivlet-web/react/inline";
      const data = { version: 1, artboard: { width: 640, height: 480 } };
      for (const R of [Rivlet, Inline]) console.log(renderToString(createElement(R, { data, className: "a" })));`;
    const { stdout } = await run("node", ["--input-type=module", "-e", script], { cwd: root });
    for (const line of stdout.trim().split("\n")) assert.equal(line, '<canvas width="640" height="480" style="aspect-ratio:640 / 480" aria-hidden="true" class="a"></canvas>');
  },

  async "the element, and the plain player from both entries"() {
    const { page, asked, until, close } = await open("element", { viewport: { width: 1000, height: 1400 } });
    await until(() => window.started);
    const info = (id) => page.evaluate((i) => document.getElementById(i).info, id);
    const live = (id, wanted) => until(([i, w]) => document.getElementById(i).info?.state === w, [id, wanted]);

    await live("src", "idle");
    await page.hover("#src");
    await live("src", "hover");
    assert.deepEqual(await page.evaluate(() => window.events.filter(([type]) => type !== "broken").map(([type, detail]) => [type, detail ?? null])), [["load", null], ["statechange", "idle"], ["statechange", "hover"]]);
    assert.equal(await page.evaluate(() => document.querySelector("#src").shadowRoot.querySelector("canvas").getAttribute("role")), "img");
    // The document came before the element, and the trigger before the document had loaded.
    await live("early", "strike");
    await live("early", "idle");
    await page.hover("#card-text");
    await live("card", "hover");
    await live("src", "idle");
    await page.mouse.move(900, 1300);
    await live("card", "idle");
    assert.match(await page.evaluate(() => window.events.find(([type]) => type === "broken")[1]), /^rivlet: document: /);

    assert.equal((await info("paused")).clock, 0);
    await page.evaluate(() => document.querySelector("#paused").play());
    await until(() => document.querySelector("#paused").info.clock > 100);
    // A new address starts over, and moving the element in the page keeps it going.
    await page.evaluate(() => { document.querySelector("#paused").src = "animations/bell.rivlet.json"; });
    await until(() => document.querySelector("#paused").player?.width && "isHovered" in document.querySelector("#paused").info.inputs && !document.querySelector("#paused").info.timeline);
    await page.evaluate(() => document.body.append(document.querySelector("#src")));
    await live("src", "idle");

    assert.equal((await info("visible")).state, "hidden");
    await page.evaluate(() => document.querySelector("#visible").scrollIntoView());
    await live("visible", "orbit");

    assert.equal(await page.evaluate(() => window.plain.setBool("isHovered", true) && window.plainInline.setBool("isHovered", true)), true);
    assert.equal(await page.evaluate(() => window.plain.setBool("nothing", true)), false);
    assert.equal(asked.filter((url) => url.endsWith(".wasm")).length, 1, "one engine for the whole page");
    await close();
  },

  async "less motion jumps to where it ends"() {
    const { page, until, close } = await open("react-inline", { reducedMotion: "reduce" });
    await until(...state("data", "idle"));
    await page.hover("#data");
    await until(...state("data", "hover"));
    assert.equal(await page.evaluate(() => window.hooks.handles.data.info.moving), false, "there at once");
    await close();
  },
};

for (const kind of ["react", "react-inline"]) {
  const name = `rivlet/${kind.replace("-", "/")}`;

  tests[`${name}: the pointer, clicks, inputs and the handle`] = async () => {
    const { page, asked, until, close } = await open(kind);
    // An imported document and an address, with nothing but that: hovering works.
    for (const id of ["data", "src"]) {
      await until(...state(id, "idle"));
      await page.hover(`#${id}`);
      await until(...state(id, "hover"));
      await page.mouse.move(990, 2990);
      await until(...state(id, "idle"));
    }
    const canvas = await page.$eval("#data", (c) => [c.className, c.getAttribute("role"), c.getAttribute("aria-label"), c.dataset.extra, c.hasAttribute("aria-hidden")]);
    assert.deepEqual(canvas, ["mine", "img", "A compass", "1", false]);
    assert.equal(await page.$eval("#src", (c) => c.getAttribute("aria-hidden")), "true");
    await page.hover("#still");
    assert.equal(await input(page, "still", "isHovered"), false, "autoInteract={false}");

    // A value from the page comes before the pointer.
    await page.hover("#controlled");
    assert.equal(await input(page, "controlled", "isHovered"), false);
    await page.click("#toggle");
    await until(...state("controlled", "hover"));
    await page.click("#toggle");
    await until(...state("controlled", "idle"));

    await page.click("#click");
    await until(...state("click", "strike"));
    // Someone who stays is answered in another way than someone who leaves.
    await until(...state("click", "waiting"));
    await page.mouse.move(990, 2990);
    await until(...state("click", "idle"));
    assert.deepEqual(await page.evaluate(() => {
      const it = window.hooks.handles.click;
      return [it.fire("clickTrigger"), it.fire("nothing"), it.setNumber("nothing", 1)];
    }), [true, false, false]);
    await until(...state("click", "strike"));

    assert.equal(await page.evaluate(() => window.hooks.handles.paused.info.clock), 0);
    await page.evaluate(() => window.hooks.handles.paused.play());
    await until(() => window.hooks.handles.paused.info.clock > 100);
    await page.evaluate(() => window.hooks.handles.paused.pause());
    const clock = await page.evaluate(() => window.hooks.handles.paused.info.clock);
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => window.hooks.handles.paused.info.clock), clock);

    assert.match(await page.evaluate(() => window.hooks.errors.join()), /node "a"/);
    assert.equal(asked.filter((url) => url.endsWith(".wasm")).length, kind === "react" ? 1 : 0, "whether the wasm file is asked for");
    await page.click("#leave");
    await page.waitForSelector("#gone");
    await close();
  };

  tests[`${name}: a card, scrolling, size and another document`] = async () => {
    const { page, until, close } = await open(kind, { viewport: { width: 1000, height: 1900 } });
    await until(...state("card", "idle"));
    await until(...state("listening", "idle"));
    const renders = await page.evaluate(() => ({ ...window.hooks.renders }));
    await page.hover("#card-text");
    await until(...state("card", "hover"));
    await page.mouse.move(990, 10);
    await until(...state("card", "idle"));
    // The keyboard gets there too. Safari leaves links out of the Tab order, so the focus is set.
    await page.keyboard.press("Tab");
    await page.focus("#card-link");
    await until(...state("card", "hover"));
    await page.evaluate(() => document.activeElement.blur());
    await until(...state("card", "idle"));
    // This one listens for itself. Leaving the canvas for the card is not leaving the card.
    await page.hover("#listening");
    await until(...state("listening", "hovered"));
    await page.hover("#listening-text");
    await page.waitForTimeout(100);
    assert.equal(await input(page, "listening", "isHovered"), true);
    assert.deepEqual(await page.evaluate(() => window.hooks.states.listening.slice(-1)), ["hovered"]);
    await page.mouse.move(990, 10);
    await until(...state("listening", "idle"));
    assert.deepEqual(await page.evaluate(() => window.hooks.renders), renders, "React did not render again");

    // Shape: from the document, and like an image where CSS says nothing.
    const size = (id) => page.$eval(`#${id}`, (c) => [c.clientWidth, c.clientHeight]);
    assert.deepEqual(await size("click"), [160, 160]);
    await until(...state("capped", "idle"));
    assert.deepEqual([await size("unsized"), await size("capped")], [[320, 320], [200, 200]]);
    await page.waitForTimeout(100);
    assert.deepEqual([await size("unsized"), await size("capped")], [[320, 320], [200, 200]], "and they stay like that");
    assert.equal(await page.evaluate(() => window.hooks.handles.swapped.info), null, "nothing to play yet");
    await page.click("#swap");
    await until(...state("swapped", "idle"));
    assert.deepEqual(await size("swapped"), [160, 160]);
    await page.click("#swap");
    await until(() => "clickTrigger" in (window.hooks.handles.swapped.info?.inputs ?? {}));
    assert.deepEqual(await size("swapped"), [160, 176]);

    if (chromium) {
      // Another screen gives the canvas more pixels at the same size. (The window has to change a
      // little too, or the emulation does not tell the page.)
      const devtools = await page.context().newCDPSession(page);
      await devtools.send("Emulation.setDeviceMetricsOverride", { width: 1001, height: 1900, deviceScaleFactor: 3, mobile: false });
      await until(() => document.querySelector("#data").width === 480);
    }

    // Both wait for the scroll: one for its input, and one that has no such input, at its first frame.
    assert.equal(await page.evaluate(() => window.hooks.handles.visible.info.state), "hidden");
    assert.equal(await page.evaluate(() => window.hooks.handles.held.info.clock), 0);
    await page.evaluate(() => document.querySelector("#held").scrollIntoView({ block: "end" }));
    await until(...state("visible", "orbit"));
    await until(() => window.hooks.handles.held.info.clock > 100);
    await close();
  };
}

const server = await startServer(dir);
site = server.address;
browser = await launch();
try {
  await runAll(tests, process.argv[2]);
} finally {
  await browser.close();
  server.stop();
}
