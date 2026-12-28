// Uses Rivlet Studio in a real browser, as a person would, and plays what comes out of it through the
// player. Usage: bun scripts/test-studio.mjs [part of a test's name]
// Needs Chrome, or a Chromium from Playwright. RIVLET_BROWSER=firefox or webkit uses that one instead.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { hostInputs, listenedInputs } from "../packages/rivlet/dist/export.js";
import { htmlSnippet, reactSnippet, rolesOf } from "../studio/js/snippet.js";
import { browserName, launch, runAll, startServer, watch } from "./browser.mjs";
import { open } from "./harness.mjs";

/** The colours of the demo animations, and the one that the Studio gives a new shape. */
const [SIGNAL, GOLD, PAPER, PETROL, NEW] = [[255, 81, 38, 255], [255, 194, 58, 255], [246, 247, 242, 255], [11, 59, 60, 255], [47, 107, 255, 255]];
let SITE;
/** Only Chromium lets a test read the clipboard, and look at the page through its developer tools. */
const chromium = browserName === "chrome";
const root = fileURLToPath(new URL("../", import.meta.url));
const preset = (name) => JSON.parse(readFileSync(`${root}demo/animations/${name}.rivlet.json`, "utf8"));
/** Gradients around a point, and shapes cut to another. */
const GLOW = `<svg width="200" height="200" xmlns="http://www.w3.org/2000/svg">
<defs>
<radialGradient id="light" gradientUnits="userSpaceOnUse" cx="100" cy="100" r="100"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#2962ff"/></radialGradient>
<clipPath id="hole"><circle cx="100" cy="100" r="50"/></clipPath>
</defs>
<g id="Lamp" clip-path="url(#hole)"><rect id="Glow" width="200" height="200" fill="url(#light)"/></g>
</svg>`;
const FIGMA = `<?xml version="1.0" encoding="UTF-8"?>
<!-- Copied from Figma -->
<svg width="200" height="200" viewBox="0 0 200 200" fill="none" xmlns="http://www.w3.org/2000/svg">
<title>Badge</title>
<g id="Left wing"><path id="Vector 1" d="M20 20H80V80H20Z" fill="#00C853"/><path id="Vector 1" d="M20 150L80 150" stroke="#2962FF" stroke-width="8"/></g>
<circle id="Dot" cx="140" cy="60" r="30" fill="#D500F9"/>
</svg>`;

/** The editor in a page of its own. Everything waits for what it needs, and gives up after 4 s. */
class Studio {
  static async open(browser, start = "compass") {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: chromium ? ["clipboard-read", "clipboard-write"] : [], acceptDownloads: true });
    const it = new Studio();
    it.page = await context.newPage();
    it.page.setDefaultTimeout(4000);
    it.errors = [];
    watch(it.page, it.errors);
    await it.page.goto(`${SITE}/studio/?open=${start}`);
    await it.page.waitForSelector("html[data-ready]");
    return it;
  }

  /** Waits until `read` in the page answers `wanted`. */
  async until(read, wanted, what, arg) {
    const end = Date.now() + 4000;
    let got;
    do {
      got = await this.page.evaluate(read, arg);
      if (typeof wanted === "function" ? wanted(got) : JSON.stringify(got) === JSON.stringify(wanted)) return got;
      await this.page.waitForTimeout(20);
    } while (Date.now() < end);
    assert.fail(`${what}: got ${JSON.stringify(got)}, wanted ${typeof wanted === "function" ? wanted : JSON.stringify(wanted)}`);
  }

  /** The panels are drawn once per frame. What is read or used right after a change waits for that. */
  drawn() {
    return this.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  }
  async read(selector, how) {
    await this.drawn();
    return this.page.$$eval(selector, how);
  }
  async layer(id) {
    await this.page.click(`.layer[data-id="${id}"] .name`);
    await this.drawn();
  }
  layers() { return this.read(".layer", (all) => all.map((l) => l.dataset.id)); }
  field(name) { return this.page.locator(`#inspector [data-property="${name}"] input[type="text"], #inspector [data-field="${name}"] input, #inspector input[data-field="${name}"]`).first(); }
  key(name) { return this.page.locator(`[data-key-for="${name}"]`); }
  async set(name, value) {
    await this.field(name).fill(String(value));
    await this.field(name).press("Enter");
  }
  /** `value` is the text in the field, or a test of its number. */
  shows(name, value) {
    const wanted = typeof value === "function" ? (text) => text !== undefined && value(Number.parseFloat(text)) : value;
    return this.until((n) => document.querySelector(`#inspector [data-property="${n}"] input[type="text"]`)?.value, wanted, `${name} in the inspector`, name);
  }
  keys(node, property) {
    return this.read(`[data-node="${node}"][data-track="${property}"] .key`, (all) => all.map((k) => Number(k.dataset.t)));
  }
  time() { return this.read("#time", ([el]) => Number.parseInt(el.textContent, 10)); }
  /** The colour on the canvas at a point of the artboard, as [r, g, b, a]. */
  pixel(x, y) {
    return this.page.evaluate(async ([ax, ay]) => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const canvas = document.querySelector("#canvas");
      const [box, board] = [canvas.getBoundingClientRect(), document.querySelector("#board").getBoundingClientRect()];
      const width = Number(document.querySelector("#board").dataset.width);
      const zoom = board.width / width;
      const density = canvas.width / box.width;
      // By way of a canvas of our own: reading from the editor's would change how the browser treats it.
      const probe = new OffscreenCanvas(1, 1).getContext("2d");
      probe.drawImage(canvas, -Math.round((board.x - box.x + ax * zoom) * density), -Math.round((board.y - box.y + ay * zoom) * density));
      return [...probe.getImageData(0, 0, 1, 1).data];
    }, [x, y]);
  }
  /** Where a point of the artboard is in the window. */
  at(x, y) {
    return this.page.evaluate(([ax, ay]) => {
      const el = document.querySelector("#board");
      const board = el.getBoundingClientRect();
      const zoom = board.width / Number(el.dataset.width);
      return [board.x + ax * zoom, board.y + ay * zoom];
    }, [x, y]);
  }
  async drag([x0, y0], [x1, y1], modifier) {
    const { mouse, keyboard } = this.page;
    await mouse.move(x0, y0);
    await mouse.down();
    if (modifier) await keyboard.down(modifier);
    await mouse.move((x0 + x1) / 2, (y0 + y1) / 2);
    await mouse.move(x1, y1);
    await mouse.up();
    if (modifier) await keyboard.up(modifier);
  }
  async middle(selector) {
    await this.drawn();
    const b = await this.page.locator(selector).first().boundingBox();
    return [b.x + b.width / 2, b.y + b.height / 2];
  }
  /** Exports a `.rivlet.json`, or another kind from the menu: "html" or "svg". */
  async export(kind) {
    if (kind) await this.page.click("#export-more");
    const [download] = await Promise.all([this.page.waitForEvent("download"), this.page.click(kind ? `[data-item="export-${kind}"]` : "#export")]);
    return { name: download.suggestedFilename(), text: readFileSync(await download.path(), "utf8") };
  }
  mode(name) { return this.page.click(`#mode >> text=${name}`); }
  live(state) { return this.until(() => document.querySelector("#live-state")?.textContent, state, "the active state"); }
  async close() {
    assert.deepEqual(this.errors, [], "no errors in the console");
    await this.page.context().close();
  }
}

const player = open("rivlet-player.wasm");
/** Loads an exported file in the module that websites use, and draws it. */
function play(text) {
  const p = new player.Player(text);
  assert.ok(p.ok, p.text);
  p.play(300);
  assert.ok(p.painted > 0, "something is drawn");
  return p;
}

const tests = {
  async "presets load and are drawn"(browser) {
    const s = await Studio.open(browser);
    assert.deepEqual((await s.layers()).slice(0, 2), ["jewel", "hub"]);
    assert.deepEqual(await s.pixel(160, 160), GOLD, "the compass is on the canvas");
    assert.equal((await s.pixel(4, 4))[3], 0, "and nothing behind it");
    assert.ok(await s.page.locator("#undo").isDisabled(), "a fresh start has nothing to undo");
    for (const [name, title] of [["paper-plane", "Paper plane"], ["theme-orb", "Theme orb"], ["bell", "Bell"], ["spark", "Spark"], ["vinyl", "Vinyl"], ["rocket", "Rocket"], ["bookmark", "Bookmark"]]) {
      await s.page.click(".menu .quiet");
      await s.page.click(`[data-item="${name}"]`);
      await s.until(() => document.querySelector("#title").value, title, "the title");
      assert.equal(await s.page.locator("[role=status] [data-kind=error]").count(), 0);
    }
    await s.close();
  },

  async "a property gets keyframes, and undo and redo work"(browser) {
    const s = await Studio.open(browser);
    await s.layer("hub");
    await s.shows("x", "0");
    await s.until(() => document.querySelector('[data-property="fillColor"] .hex').value, "#14211F", "the fill");
    // Without Auto-Key it is the design that changes.
    await s.set("x", 30);
    assert.deepEqual(await s.keys("hub", "x"), []);
    await s.page.keyboard.press("ControlOrMeta+z");
    await s.shows("x", "0");
    await s.page.keyboard.press("ControlOrMeta+Shift+z");
    await s.shows("x", "30");
    await s.page.click("#undo");
    // The diamond adds and removes.
    await s.key("rotation").click();
    await s.until(() => document.querySelector('[data-key-for="rotation"]').getAttribute("aria-pressed"), "true", "the diamond");
    assert.deepEqual(await s.keys("hub", "rotation"), [0]);
    await s.key("rotation").click();
    await s.until(() => document.querySelectorAll('[data-node="hub"][data-track="rotation"]').length, 0, "no track");
    // Auto-Key at another time.
    await s.page.click("#auto-key");
    const ruler = await s.page.locator(".ruler .lane").boundingBox();
    await s.page.mouse.click(ruler.x + ruler.width / 2, ruler.y + 8);
    const t = await s.time();
    assert.ok(Math.abs(t - 2600) < 15, `the middle of 5200 ms, not ${t}`);
    await s.set("opacity", 0.5);
    await s.until(() => [...document.querySelectorAll('[data-node="hub"][data-track="opacity"] .key')].length, 1, "one keyframe");
    assert.deepEqual(await s.keys("hub", "opacity"), [t]);
    await s.page.keyboard.press("ControlOrMeta+z");
    await s.until(() => document.querySelectorAll('[data-node="hub"][data-track="opacity"]').length, 0, "undone");
    await s.page.keyboard.press("ControlOrMeta+y");
    await s.until(() => document.querySelectorAll('[data-node="hub"][data-track="opacity"]').length, 1, "done again");
    // An animated property without Auto-Key and without a keyframe here says so, and stays.
    await s.page.click("#auto-key");
    await s.layer("needle");
    const before = await s.field("rotation").inputValue();
    await s.set("rotation", 99);
    await s.until(() => document.querySelector("#toast").textContent, (text) => text.includes("animated"), "the hint");
    await s.shows("rotation", before);
    // The engine refuses, and the document stays as it was.
    await s.layer("north-mark");
    await s.page.fill('[data-field="d"]', "M0 0 nonsense");
    await s.page.locator('[data-field="d"]').blur();
    await s.until(() => document.querySelector("#toast [data-kind=error]")?.textContent, (text) => text?.includes("path data"), "the error");
    assert.match(await s.page.inputValue('[data-field="d"]'), /^M160 58/);
    await s.close();
  },

  async "the handles on the canvas"(browser) {
    const s = await Studio.open(browser, "bell");
    await s.page.click(".menu .quiet");
    await s.page.click('[data-item="new"]');
    await s.page.click('[data-add="rect"]');
    await s.until(() => document.querySelectorAll("#handles [data-corner]").length, 4, "four corners");
    // 120 × 120 around (240, 240), and its pivot in the middle.
    await s.drag(await s.at(220, 220), await s.at(260, 200));
    await s.shows("x", (v) => Math.abs(v - 40) < 1.5);
    await s.shows("y", (v) => Math.abs(v + 20) < 1.5);
    await s.page.keyboard.press("ControlOrMeta+z");
    await s.shows("x", "0");
    await s.shows("y", "0");
    // A quarter turn, with Shift for whole steps.
    const knob = await s.middle('[data-handle="rotate"]');
    await s.drag(knob, await s.at(420, 243), "Shift");
    await s.shows("rotation", "90°");
    await s.page.keyboard.press("ControlOrMeta+z");
    await s.shows("rotation", "0°");
    // The corner to twice the distance from the pivot.
    await s.drag(await s.at(300, 300), await s.at(360, 330));
    await s.shows("scaleX", (v) => Math.abs(v - 2) < 0.04);
    await s.shows("scaleY", (v) => Math.abs(v - 1.5) < 0.04);
    await s.page.keyboard.press("ControlOrMeta+z");
    await s.shows("scaleX", "1");
    // The pivot moves and the drawing does not, also when it is turned.
    await s.set("rotation", 30);
    const corner = await s.middle("[data-corner]");
    await s.drag(await s.middle('[data-handle="pivot"]'), await s.at(200, 200));
    await s.shows("pivotX", (v) => Math.abs(v - 240) > 5);
    const after = await s.middle("[data-corner]");
    assert.ok(Math.hypot(after[0] - corner[0], after[1] - corner[1]) < 0.5, "the corner stays where it was");
    // Keys, a click on nothing, and a click on the shape.
    const x = Number.parseFloat(await s.field("x").inputValue());
    await s.page.keyboard.press("Shift+ArrowRight");
    await s.shows("x", (v) => Math.abs(v - x - 10) < 0.02);
    await s.page.mouse.click(...(await s.at(10, 10)));
    await s.until(() => document.querySelectorAll("#handles [data-corner]").length, 0, "nothing is selected");
    await s.page.mouse.click(...(await s.at(250, 240)));
    await s.until(() => document.querySelector('.layer[aria-selected="true"]')?.dataset.id, "rect", "the shape is selected");
    // Zoom, pan and fit.
    const box = await s.page.locator("#board").boundingBox();
    await s.page.mouse.move(...(await s.at(100, 100)));
    await s.page.keyboard.down("Space");
    await s.drag(await s.at(100, 100), await s.at(150, 100));
    await s.page.keyboard.up("Space");
    await s.until(() => document.querySelector("#play").getAttribute("aria-pressed"), "false", "panning does not play");
    assert.ok((await s.page.locator("#board").boundingBox()).x > box.x + 20, "it was moved");
    await s.page.keyboard.press("ControlOrMeta+0");
    assert.deepEqual(await s.page.locator("#board").boundingBox(), box);
    await s.close();
  },

  async "layers: visibility, order, groups, names and copies"(browser) {
    const s = await Studio.open(browser);
    const { page } = s;
    await page.hover('.layer[data-id="north-mark"]');
    await page.click('.layer[data-id="north-mark"] .eye');
    await s.until(() => document.querySelector('.layer[data-id="north-mark"]').className, "layer off", "it is hidden");
    assert.notDeepEqual(await s.pixel(160, 70), SIGNAL);
    await page.click('.layer[data-id="north-mark"] .eye');
    await page.dblclick('.layer[data-id="north-mark"] .name');
    await page.fill(".rename", "Façade");
    await page.keyboard.press("Enter");
    await s.until(() => document.querySelector('.layer[data-id="north-mark"] .name')?.textContent, "Façade", "the new name");
    // The copy brings its movements with it.
    await s.layer("needle");
    await page.keyboard.press("ControlOrMeta+d");
    await s.until(() => document.querySelector('.layer[aria-selected="true"]').dataset.id, "needle-2", "the copy is selected");
    assert.deepEqual(await s.keys("needle-2", "rotation"), await s.keys("needle", "rotation"));
    await page.keyboard.press("Delete");
    await s.until(() => document.querySelectorAll('[data-id="needle-2"], [data-node="needle-2"]').length, 0, "it is gone, with its tracks");
    await s.layer("minor-ticks");
    await page.click('#layers [aria-label="Move up"]');
    await s.until(() => [...document.querySelectorAll(".layer")].map((l) => l.dataset.id).slice(10, 13), ["cardinal-ticks", "minor-ticks", "major-ticks"], "one step up");
    // Into another group with the mouse.
    await s.drag(await s.middle('.layer[data-id="north-mark"] .name'), await s.middle('.layer[data-id="needle"] .name'));
    await s.until(() => document.querySelector('.layer[data-id="north-mark"]').getAttribute("aria-level"), "2", "in a group");
    assert.ok((await s.layers()).indexOf("north-mark") < (await s.layers()).indexOf("shadow"));
    await s.layer("north-mark");
    await page.click('[data-add="group"]');
    await s.until(() => document.querySelector('.layer[data-id="north-mark"]').getAttribute("aria-level"), "3", "in a group of its own");
    // A new id is followed everywhere.
    await s.layer("shadow");
    await s.set("id", "shade");
    await s.until(() => document.querySelectorAll('[data-node="shade"]').length, 1, "the track follows the id");
    play((await s.export()).text);
    await s.close();
  },

  async "the timeline: scrubbing, playing, keyframes and easing"(browser) {
    const s = await Studio.open(browser);
    const { page } = s;
    await page.selectOption("#timeline-select", "seek");
    await s.drawn();
    const ruler = await page.locator(".ruler .lane").boundingBox();
    const y = ruler.y + 8;
    const start = await s.pixel(157, 104);
    assert.deepEqual(start, SIGNAL, "the needle points north");
    await s.drag([ruler.x + 16, y], [ruler.x + ruler.width - 16, y]);
    assert.equal(await s.time(), 1300);
    assert.deepEqual(await s.pixel(157, 104), PAPER, "the picture follows");
    await page.keyboard.press("Home");
    await s.until(() => document.querySelector("#time").textContent.startsWith("0 "), true, "back at the start");
    await page.keyboard.press("Space");
    await s.until(() => Number.parseInt(document.querySelector("#time").textContent, 10), (t) => t > 60, "it plays");
    await page.click("#play");
    const paused = await s.time();
    await page.waitForTimeout(120);
    assert.equal(await s.time(), paused, "it is paused");
    assert.ok(paused < 1300);
    await page.click("#play");
    await s.until(() => [Number.parseInt(document.querySelector("#time").textContent, 10), document.querySelector("#play").getAttribute("aria-pressed")], [1300, "false"], "once stops at the end");

    const key = '[data-node="bearing-arc"][data-track="trimEnd"] .key >> nth=1';
    const [kx, ky] = await s.middle(key);
    const scale = (ruler.width - 32) / 1300;
    await s.drag([kx, ky], [kx + 100 * scale, ky]);
    await s.until(() => [...document.querySelectorAll('[data-node="bearing-arc"][data-track="trimEnd"] .key')].map((k) => k.dataset.t), ["0", "440", "860"], "the keyframe moved");
    await page.keyboard.press("ControlOrMeta+z");
    await s.until(() => document.querySelectorAll('[data-node="bearing-arc"][data-track="trimEnd"] .key')[1].dataset.t, "340", "one undo for the drag");
    await page.click(key);
    await s.until(() => document.querySelector("#time").textContent.startsWith("340 "), true, "the playhead goes to it");
    await page.click('.ease >> text="Bézier"');
    await page.click('[data-preset="backOut"]');
    const curve = () => document.querySelector(".graph .curve").getAttribute("d");
    const back = await s.until(curve, (d) => d.length > 100, "a curve");
    const hand = await s.middle('[data-hand="1"]');
    await s.drag(hand, [hand[0] + 40, hand[1] + 30]);
    await s.until(curve, (d) => d !== back, "the curve follows the handle");
    await page.click('.ease >> text="Spring"');
    await page.locator('.ease input[data-field="stiffness"]').fill("400");
    await page.click('.ease >> text="Hold"');
    await s.until(() => document.querySelectorAll('[data-node="bearing-arc"][data-track="trimEnd"] .span')[1].className, "span hold", "held");
    await page.keyboard.press("Delete");
    await s.until(() => document.querySelectorAll('[data-node="bearing-arc"][data-track="trimEnd"] .key').length, 2, "the keyframe is deleted");
    assert.ok((await s.layers()).includes("bearing-arc"), "and not the layer");
    // A double click in a row adds one.
    const row = await page.locator('[data-node="bearing-arc"][data-track="trimEnd"] .lane').boundingBox();
    await page.mouse.dblclick(row.x + row.width / 2, row.y + 12);
    await s.until(() => document.querySelectorAll('[data-node="bearing-arc"][data-track="trimEnd"] .key').length, 3, "a new keyframe");

    await page.click("#new-timeline");
    await s.until(() => document.querySelector("#timeline-select").value, "timeline-4", "the new timeline");
    await page.click('#transport >> text="Rename"');
    await page.fill('[aria-label="Timeline name"]', "Bounce");
    await page.keyboard.press("Enter");
    await s.until(() => document.querySelector("#timeline-select")?.selectedOptions[0].textContent, "Bounce", "its name");
    await page.click('#transport >> text="Ping-pong"');
    const { text } = await s.export();
    assert.deepEqual(JSON.parse(text).timelines.map((t) => [t.name ?? t.id, t.loop]), [["drift", "loop"], ["seek", "once"], ["settle", "once"], ["Bounce", "pingpong"]]);
    play(text);
    await s.close();
  },

  async "SVG from the dialog, the clipboard and a file"(browser) {
    const s = await Studio.open(browser);
    const { page } = s;
    const before = await s.layers();
    await page.click("#import-svg");
    await page.fill("#svg-dialog textarea", FIGMA);
    await page.click('#svg-dialog >> text="Add to document"');
    await s.until(() => document.querySelector('.layer[aria-selected="true"]')?.dataset.id, "badge", "the import is selected");
    assert.deepEqual(await s.layers(), ["badge", "Dot", "Left-wing", "Vector-1-2", "Vector-1", ...before]);
    assert.deepEqual(await s.pixel(50, 50), [0, 200, 83, 255], "the path");
    assert.deepEqual(await s.pixel(50, 150), [41, 98, 255, 255], "the line");
    assert.deepEqual(await s.pixel(140, 60), [213, 0, 249, 255], "the circle");
    await s.layer("Dot");
    await s.shows("pivotX", "140");
    // The same again from the clipboard, as Figma puts it there. Ids stay unique.
    await page.bringToFront();
    await page.mouse.click(...(await s.at(316, 316)));
    await page.evaluate((text) => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, FIGMA);
    await s.until(() => document.querySelector('.layer[aria-selected="true"]')?.dataset.id, "badge-2", "pasted");
    assert.equal(new Set(await s.layers()).size, before.length + 10);
    await page.keyboard.press("ControlOrMeta+z");
    await s.until(() => document.querySelectorAll(".layer").length, before.length + 5, "one undo for the paste");
    // Shapes without an <svg>, dropped as a file.
    const dropped = await page.evaluateHandle(() => {
      const data = new DataTransfer();
      data.items.add(new File(['<rect id="loose" x="250" y="10" width="60" height="60" fill="#111111"/>'], "loose.svg", { type: "image/svg+xml" }));
      return data;
    });
    await page.dispatchEvent("#viewport", "drop", { dataTransfer: dropped });
    await s.until(() => document.querySelector('.layer[aria-selected="true"]')?.dataset.id, "loose", "dropped");
    assert.deepEqual(await s.pixel(280, 40), [17, 17, 17, 255]);
    // Broken SVG says so and changes nothing.
    await page.click("#import-svg");
    await page.fill("#svg-dialog textarea", "<svg><g></svg>");
    await page.click('#svg-dialog >> text="Add to document"');
    await s.until(() => document.querySelector("#toast [data-kind=error]")?.textContent, (t) => Boolean(t), "the error");
    await page.fill("#svg-dialog textarea", FIGMA);
    await page.click('#svg-dialog >> text="As new document"');
    await s.until(() => [document.querySelector("#title").value, document.querySelectorAll(".layer").length], ["Badge", 4], "a document of its own");
    const { name, text } = await s.export();
    assert.equal(name, "badge.rivlet.json");
    assert.deepEqual(JSON.parse(text).artboard, { width: 200, height: 200 });
    play(text);
    await s.close();
  },

  async "preview runs the state machine"(browser) {
    const s = await Studio.open(browser);
    const { page } = s;
    await s.mode("Preview");
    await s.live("idle");
    assert.equal(await page.locator("#handles > *").count(), 0, "no handles");
    await page.click('#hud [data-live="isHovered"]');
    await s.live("hover");
    // The dot at the end of the arc is only there while hovered.
    await s.until(() => document.querySelector("#hud .from").textContent, "at rest", "it settles");
    assert.deepEqual(await s.pixel(246, 74), PAPER);
    await page.click('#hud [data-live="isHovered"]');
    await s.live("idle");
    // The pointer does the same, as on a page.
    await page.mouse.move(...(await s.at(160, 160)));
    await s.live("hover");
    await page.click("#tabs >> text=State machine");
    await s.live("idle");
    await page.mouse.move(...(await s.at(160, 160)));
    await s.until(() => document.querySelector('[data-state="hover"]').hasAttribute("data-active"), true, "the badge in the list");
    await s.mode("Edit");
    await s.until(() => document.querySelector("#hud").hidden, true, "the display is gone");
    await s.close();
  },

  async "preview fires triggers and listeners"(browser) {
    const s = await Studio.open(browser, "bell");
    const { page } = s;
    await s.mode("Preview");
    await s.live("idle");
    await page.click('#hud [data-live="clickTrigger"]');
    await s.live("strike");
    await s.live("idle");
    await page.mouse.click(...(await s.at(160, 160)));
    await s.live("strike");
    await page.click(".menu .quiet");
    await page.click('[data-item="rocket"]');
    await s.live("hidden");
    await page.click('#hud [data-live="Visible"]');
    await s.live("orbit");
    await page.mouse.click(...(await s.at(200, 200)));
    await s.live("boost");
    // The document's own listeners: the same press turns it on and off.
    await page.click(".menu .quiet");
    await page.click('[data-item="bookmark"]');
    await s.live("idle");
    await page.mouse.click(...(await s.at(160, 160)));
    await s.live("saved-hover");
    await page.mouse.click(...(await s.at(160, 160)));
    await s.live("hover");
    await s.close();
  },

  async "a state machine from nothing"(browser) {
    const s = await Studio.open(browser);
    const { page } = s;
    const column = (name) => page.locator(`[data-column="${name}"]`);
    await page.click(".menu .quiet");
    await page.click('[data-item="new"]');
    await page.click('[data-add="circle"]');
    await page.click("#auto-key");
    await s.set("x", 0);
    await page.keyboard.press("End");
    await s.set("x", 100);
    await page.click("#tabs >> text=State machine");
    await page.click('text="Add a state machine"');
    await page.click('[aria-label="Add input"]');
    await page.fill('[data-input="input"] [aria-label="Input name"]', "lit");
    await page.keyboard.press("Enter");
    await page.click('[aria-label="Add input"]');
    await page.selectOption('[data-input="input"] [aria-label="Input type"]', "trigger");
    await page.click('[aria-label="Add state"]');
    await page.fill('[data-state="state"] [aria-label="State id"]', "glow");
    await page.keyboard.press("Enter");
    await page.selectOption('[data-state="idle"] [aria-label="Timeline"]', "");
    await page.click('[aria-label="Add transition"]');
    await page.click('[aria-label="Add transition"]');
    const second = column("transitions").locator(".card").nth(1);
    await second.locator('[aria-label="From"]').selectOption("*");
    await second.locator('[aria-label="To"]').selectOption("idle");
    await second.locator('[aria-label="Input"]').selectOption("input");
    await second.locator('[aria-label^="Exit time"]').fill("0.5");
    await page.keyboard.press("Enter");
    await page.click('[aria-label="Add listener"]');
    await column("listeners").locator('[aria-label="Event"]').selectOption("pointerEnter");
    await column("listeners").locator('[aria-label="Target"]').selectOption("circle");
    const { text } = await s.export();
    const { stateMachine: m } = JSON.parse(text);
    assert.deepEqual(m.inputs, [{ name: "lit", type: "bool", default: false }, { name: "input", type: "trigger" }]);
    assert.deepEqual(m.states, [{ id: "idle" }, { id: "glow", timelineId: "timeline-1" }]);
    assert.deepEqual(m.transitions, [
      { from: "idle", to: "glow", conditions: [{ input: "lit", op: "eq", value: true }], blendMs: 200 },
      { from: "*", to: "idle", conditions: [{ input: "input", op: "triggered" }], blendMs: 200, exitTime: 0.5 },
    ]);
    assert.deepEqual(m.listeners, [{ targetNodeId: "circle", event: "pointerEnter", action: { setBool: { input: "lit", value: true } } }]);
    const p = play(text);
    p.pointer(0, 240, 240);
    p.play(100);
    assert.equal(p.info.state, "glow", "the player agrees");
    // And here, with a real mouse.
    await s.mode("Preview");
    await page.mouse.move(...(await s.at(240, 240)));
    await s.live("glow");
    // Without its input a transition would fire at once, so it goes too.
    await s.mode("Edit");
    await page.click('[aria-label="Delete lit"]');
    await s.until(() => ["transitions", "listeners"].map((c) => document.querySelectorAll(`[data-column="${c}"] .card`).length), [1, 0], "what used the input");
    await s.close();
  },

  async "export gives a file that the player plays"(browser) {
    const s = await Studio.open(browser);
    const same = await s.export();
    assert.equal(same.name, "compass.rivlet.json");
    // Untouched, it is the preset again: the same picture in every frame.
    const [mine, theirs] = [play(same.text), play(JSON.stringify(preset("compass")))];
    for (const p of [mine, theirs]) p.bool("isHovered", 1);
    for (let i = 0; i < 12; i++) {
      mine.play(50);
      theirs.play(50);
      assert.deepEqual(mine.frame(), theirs.frame());
    }
    await s.page.fill("#title", "Größe Ålesund 2");
    await s.page.keyboard.press("Enter");
    await s.until(() => document.querySelector("#dirty").hasAttribute("data-on"), true, "not exported yet");
    await s.layer("north-mark");
    await s.page.click('[data-field="fill-kind"] >> text="Linear"');
    await s.until(() => document.querySelectorAll(".stop").length, 2, "two stops");
    const { name, text } = await s.export();
    assert.equal(name, "grosse-alesund-2.rivlet.json");
    await s.until(() => document.querySelector("#dirty").hasAttribute("data-on"), false, "exported");
    assert.match(text, /^\{\n {2}"version": 1,\n {2}"name": "Größe Ålesund 2",/);
    assert.equal(JSON.parse(text).nodes.find((n) => n.id === "north-mark").fill.type, "linearGradient");
    play(text);
    await s.close();
  },

  async "a path morphs between keyframes"(browser) {
    const s = await Studio.open(browser);
    const { page } = s;
    const path = (d) => page.locator('#inspector [data-field="d"]').fill(d).then(() => page.keyboard.press("Enter"));
    await page.click(".menu .quiet");
    await page.click('[data-item="new"]');
    await page.click('[data-add="path"]');
    await path("M100 100H200V200H100Z");
    await page.click('[data-field="fill-kind"] >> text="Solid"');
    await s.key("d").click();
    await s.until(() => document.querySelector('[data-key-for="d"]').getAttribute("aria-pressed"), "true", "the diamond");
    await page.click("#auto-key");
    await page.keyboard.press("End");
    // Twice as many corners, which the square is split to follow.
    await path("M100 100L200 50L300 100L350 200L300 300L200 350L100 300L50 200Z");
    assert.deepEqual(await s.keys("path", "d"), [0, 1000]);
    assert.deepEqual((await s.pixel(290, 250)).slice(0, 3), NEW.slice(0, 3), "the large shape");
    const ruler = await page.locator(".ruler .lane").boundingBox();
    await page.mouse.click(ruler.x + ruler.width / 2, ruler.y + 8);
    await s.until(() => document.querySelector('#inspector [data-field="d"]').value, (d) => /^M100 100C/.test(d) && d !== "", "the shape between them");
    assert.equal((await s.pixel(290, 250))[3], 0, "not that large yet");
    assert.equal((await s.pixel(210, 200))[3], 255, "but larger than the square");
    // A keyframe has its shape in the panel, and an unlike number of parts is explained.
    await page.click('[data-node="path"][data-track="d"] .key >> nth=0');
    assert.equal(await page.inputValue('[data-field="key-path"]'), "M100 100H200V200H100Z");
    await page.fill('[data-field="key-path"]', "M100 100H200V200H100ZM0 0H10V10Z");
    await page.keyboard.press("Enter");
    await s.until(() => document.querySelector(".ease").textContent, (t) => t.includes("2 parts and the next has 1"), "the hint");
    await page.keyboard.press("ControlOrMeta+z");
    // Nonsense changes nothing.
    await page.click('[data-node="path"][data-track="d"] .key >> nth=0');
    await page.fill('[data-field="key-path"]', "M0 0 nonsense");
    await page.locator('[data-field="key-path"]').blur();
    await s.until(() => document.querySelector("#toast [data-kind=error]")?.textContent, (t) => t?.includes("path data"), "the error");
    const { text } = await s.export();
    assert.deepEqual(JSON.parse(text).timelines[0].tracks.map((t) => [t.property, t.keyframes.length]), [["d", 2]]);
    const p = play(text);
    const early = p.frame();
    p.play(300);
    assert.notDeepEqual(p.frame(), early, "it moves in the player");
    await s.close();
  },

  async "SVG with a radial gradient and a clip path, and how they are edited"(browser) {
    const s = await Studio.open(browser);
    const { page } = s;
    await page.click("#import-svg");
    await page.fill("#svg-dialog textarea", GLOW);
    await page.click('#svg-dialog >> text="As new document"');
    await s.until(() => document.querySelectorAll(".layer").length, 2, "the import");
    const near = (got, wanted) => assert.ok(got.every((v, i) => Math.abs(v - wanted[i]) < 6), `${got} is not ${wanted}`);
    near(await s.pixel(100, 100), [255, 255, 255, 255]);
    near(await s.pixel(140, 100), [169, 192, 255, 255]);
    assert.equal((await s.pixel(20, 20))[3], 0, "cut off");
    await s.layer("Lamp");
    assert.equal(await s.field("r").inputValue(), "50");
    assert.equal(await page.locator("#handles .clip").count(), 1, "the clip is outlined");
    await s.set("r", 95);
    near(await s.pixel(180, 100), [84, 129, 255, 255]);
    await page.click('[data-field="clip-kind"] >> text="Rect"');
    assert.equal((await s.pixel(100, 100))[3], 255);
    await page.click('[data-field="clip-kind"] >> text="Path"');
    await page.fill('[data-field="clip-d"]', "M0 0H100V200H0Z");
    await page.keyboard.press("Enter");
    await s.until(() => document.querySelector("#handles .clip").getAttribute("d"), "M0 0H100V200H0Z", "the new outline");
    assert.equal((await s.pixel(140, 100))[3], 0, "the right half is cut off");
    await page.click('[data-clip="remove"]');
    near(await s.pixel(140, 100), [169, 192, 255, 255]);
    await page.keyboard.press("ControlOrMeta+z");
    // The gradient: its centre, another kind, and on the stroke.
    await s.layer("Glow");
    assert.deepEqual(await s.read('[data-gradient="fill"] [data-field] input', (all) => all.map((i) => i.value)), ["100", "100", "100", "100", "100"]);
    await s.set("cx", 50);
    await s.set("fx", 50);
    near(await s.pixel(50, 100), [255, 255, 255, 255]);
    await page.click('[aria-label="Add stroke"]');
    await page.click('[data-field="stroke-kind"] >> text="Radial"');
    await s.until(() => document.querySelectorAll('[data-gradient="stroke"] .stop').length, 2, "a gradient for the stroke");
    await page.click('[data-field="fill-kind"] >> text="Linear"');
    const { text } = await s.export();
    const [lamp] = JSON.parse(text).nodes;
    assert.equal(lamp.clipPath, "M0 0H100V200H0Z");
    assert.equal(lamp.children[0].fill.type, "linearGradient");
    assert.deepEqual(lamp.children[0].fill.stops.map((stop) => stop.color), ["#ffffff", "#2962ff"], "with the same colours");
    assert.equal(lamp.children[0].stroke.gradient.type, "radialGradient");
    assert.ok([13, 17, 18, 19].every((op) => play(text).used.has(op)), "and the player draws it all");
    await s.close();
  },

  async "instances of components"(browser) {
    const s = await Studio.open(browser, "theme-orb");
    const { page } = s;
    await page.mouse.click(...(await s.at(5, 5)));
    await page.click('[data-component="ray"]');
    await s.until(() => document.querySelector('.layer[aria-selected="true"]')?.dataset.id, "ray", "a new instance");
    await s.set("speed", 2);
    await s.set("timeOffsetMs", 250);
    await page.selectOption('[data-field="componentId"]', "star");
    await s.until(() => document.querySelector('[data-field="timelineId"]')?.value, "twinkle", "its timeline");
    await s.key("x").click();
    const { text } = await s.export();
    const made = JSON.parse(text).nodes.at(-1);
    assert.deepEqual([made.type, made.componentId, made.speed, made.timeOffsetMs], ["instance", "star", 2, 250]);
    play(text);
    // It keeps its own time where nothing else moves.
    await page.click(".menu .quiet");
    await page.click('[data-item="vinyl"]');
    await s.until(() => document.querySelector("#title").value, "Vinyl", "the title");
    await page.click('[data-component="bar"]');
    await s.until(() => document.querySelector('.layer[aria-selected="true"]')?.dataset.id, "bar", "one more bar");
    const p = play((await s.export()).text);
    const before = p.frame();
    p.play(200);
    assert.notDeepEqual(p.frame(), before, "it plays by itself, with the rest of the document at rest");
    await s.close();
  },

  async "a standalone page and an SVG of a frame"(browser) {
    const s = await Studio.open(browser, "spark");
    const { page } = s;
    const { name, text: html } = await s.export("html");
    assert.equal(name, "spark.html");
    // Opened as a file, by itself in an empty folder, and it asks for nothing else.
    const dir = `${root}target/standalone/`;
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}${name}`, html);
    const alone = await page.context().newPage();
    const asked = [];
    alone.on("request", (r) => { if (!r.url().startsWith("data:")) asked.push(r.url()); });
    watch(alone, s.errors);
    await alone.goto(pathToFileURL(`${dir}${name}`).href);
    await alone.waitForFunction(() => window.rivlet.info);
    assert.deepEqual(asked.filter((url) => url !== pathToFileURL(`${dir}${name}`).href), [], "nothing but the file itself");
    const color = (x, y) => alone.evaluate(([ax, ay]) => {
      const c = document.querySelector("canvas");
      const probe = new OffscreenCanvas(1, 1).getContext("2d");
      probe.drawImage(c, (-c.width * ax) / 320, (-c.height * ay) / 320);
      return [...probe.getImageData(0, 0, 1, 1).data];
    }, [x, y]);
    assert.deepEqual(await color(160, 160), GOLD, "the spark is drawn");
    assert.deepEqual(await color(4, 4), PETROL, "on its own background");
    const state = () => alone.evaluate(() => window.rivlet.info.state);
    assert.equal(await state(), "idle");
    await alone.hover("canvas");
    await alone.waitForFunction(() => window.rivlet.info.state !== "idle");
    await alone.close();
    rmSync(dir, { recursive: true, force: true });

    // The frame at the playhead, as the canvas shows it.
    const ruler = await page.locator(".ruler .lane").boundingBox();
    await page.mouse.click(ruler.x + ruler.width * 0.55, ruler.y + 8);
    const points = [[160, 160], [160, 196], [180, 136], [90, 160], [200, 70], [12, 12]];
    const shown = [];
    for (const [x, y] of points) shown.push(await s.pixel(x, y));
    const svg = await s.export("svg");
    assert.equal(svg.name, "spark.svg");
    assert.match(svg.text, /<radialGradient id="spark-g1"/);
    assert.match(svg.text, /<clipPath id="spark-c/);
    assert.match(svg.text, /<title>Spark<\/title>/);
    const drawn = await page.evaluate(async ([source, at]) => {
      const image = new Image();
      image.src = URL.createObjectURL(new Blob([source], { type: "image/svg+xml" }));
      await image.decode();
      const c = new OffscreenCanvas(320, 320).getContext("2d", { willReadFrequently: true });
      c.drawImage(image, 0, 0);
      return at.map(([x, y]) => [...c.getImageData(x, y, 1, 1).data]);
    }, [svg.text, points]);
    drawn.forEach((got, i) => got.forEach((v, k) => assert.ok(Math.abs(v - shown[i][k]) < 8, `at ${points[i]}: ${got} is not ${shown[i]}`)));
    // And back in again.
    await page.click(".menu .quiet");
    await page.click('[data-item="new"]');
    await page.click("#import-svg");
    await page.fill("#svg-dialog textarea", svg.text);
    await page.click('#svg-dialog >> text="Add to document"');
    await s.until(() => document.querySelectorAll(".layer").length, (n) => n > 4, "its layers");
    await s.close();
  },

  async "the code dialog"(browser) {
    const s = await Studio.open(browser);
    const { page } = s;
    const text = (id) => page.locator(`#code-dialog [data-code="${id}"]`).textContent();
    const copied = async (id) => {
      await page.click(`#code-dialog [data-copy="${id}"]`);
      await s.until((k) => document.querySelector(`[data-copy="${k}"]`).textContent, "Copied", "the button says so", id);
      return chromium ? page.evaluate(() => navigator.clipboard.readText()) : text(id);
    };
    await page.click("#copy-code");
    assert.equal(await copied("install"), "npm install rivlet-web");
    const react = await copied("react");
    assert.equal(react, await text("react"));
    assert.match(react, /import \{ Rivlet \} from "rivlet-web\/react";\nimport animation from "\.\/compass\.rivlet\.json";/);
    assert.match(react, /<Rivlet data=\{animation\} hoverTarget=\{card\} \/>/);
    const [saved] = await Promise.all([page.waitForEvent("download"), page.click("#code-dialog [data-save]")]);
    assert.equal(saved.suggestedFilename(), "compass.rivlet.json");
    // The arrow keys go to the next tab.
    await page.focus("#tab-react");
    await page.keyboard.press("ArrowRight");
    await s.until(() => document.activeElement.id, "tab-html", "the next tab");
    const html = await copied("html");
    assert.match(html, /<script type="module" src="https:[^"]+\/rivlet\.js"><\/script>/);
    assert.match(html, /<rivlet-player src="compass\.rivlet\.json" hover-target="\.card"><\/rivlet-player>/);
    await page.click("#tab-standalone");
    for (const [kind, start] of [["html", "<!doctype html>"], ["svg", "<svg"]]) {
      const [file] = await Promise.all([page.waitForEvent("download"), page.click(`#code-dialog [data-download="${kind}"]`)]);
      assert.equal(file.suggestedFilename(), `compass.${kind}`);
      assert.ok(readFileSync(await file.path(), "utf8").startsWith(start));
    }
    await page.click("#code-dialog [data-close]");
    // Each kind of input has its own code.
    for (const [name, wanted, not] of [["rocket", /playWhenVisible visibleDelay=\{300\}/, /hoverTarget|fire/], ["bookmark", /<Rivlet data=\{animation\} hoverTarget=\{card\} \/>/, /inputs|fire/], ["spark", /inputs=\{\{ turbo \}\}/, /hoverTarget|fire/]]) {
      await page.click(".menu .quiet");
      await page.click(`[data-item="${name}"]`);
      await s.until(() => document.querySelector("#title").value, preset(name).name, "the title");
      await page.click("#copy-code");
      if (name === "rocket") await page.click("#tab-react");
      assert.match(await text("react"), wanted);
      assert.doesNotMatch(await text("react"), not);
      await page.keyboard.press("Escape");
    }
    await s.close();
  },

  async "it can be installed as an app"(browser) {
    if (!chromium) return;
    const s = await Studio.open(browser);
    const devtools = await s.page.context().newCDPSession(s.page);
    const { errors, data } = await devtools.send("Page.getAppManifest");
    assert.deepEqual(errors, []);
    const { icons } = JSON.parse(data);
    for (const { src } of icons) assert.equal((await s.page.request.get(`${SITE}/studio/${src}`)).status(), 200, src);
    const { installabilityErrors } = await devtools.send("Page.getInstallabilityErrors");
    // A private window can never install anything, and that is what tests run in.
    assert.deepEqual(installabilityErrors.map((e) => e.errorId).filter((id) => id !== "in-incognito"), []);
    await s.close();
  },

  async "the old address goes on to the new one"(browser) {
    const page = await (await browser.newContext()).newPage();
    await page.goto(`${SITE}/editor/?open=bell`);
    await page.waitForURL(`${SITE}/studio/?open=bell`);
    await page.waitForFunction(() => document.querySelector("#title")?.value === "Bell");
    await page.context().close();
  },

  async "the React and HTML code"() {
    // Compiled against the package itself, for every preset and some names that are hard to write.
    const dir = `${root}target/snippets/`;
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const odd = { name: "3 Odd inputs", artboard: { width: 10, height: 20 }, stateMachine: { inputs: [
      { name: "isHovered", type: "bool" }, { name: "heat level", type: "number", default: 2 }, { name: "heat-level", type: "number" }, { name: "On", type: "bool", default: true },
      { name: "class", type: "bool" }, { name: "poke", type: "trigger" }, { name: "say \"hi\" </script>", type: "trigger" }] } };
    const docs = [...readdirSync(`${root}demo/animations`).map((f) => preset(f.replace(".rivlet.json", ""))), odd, { ...odd, name: "Rivlet", stateMachine: { inputs: odd.stateMachine.inputs.slice(5) } }, { name: "", artboard: { width: 1, height: 1 } }];
    const bare = docs.at(-1);
    assert.match(reactSnippet(bare, rolesOf(bare, hostInputs(bare), listenedInputs(bare))), /return <Rivlet data=\{animation\} \/>;/, "nothing to connect, and nothing extra");
    docs.forEach((doc, i) => {
      const roles = rolesOf(doc, hostInputs(doc), listenedInputs(doc));
      const code = reactSnippet(doc, roles);
      writeFileSync(`${dir}${i}.tsx`, code);
      writeFileSync(`${dir}${code.match(/from "\.\/(.+?\.json)"/)[1]}`, JSON.stringify({ version: 1, ...doc }));
      assert.equal(htmlSnippet(doc, roles).match(/<script/g).length, htmlSnippet(doc, roles).match(/<\/script>/g).length, "nothing ends a script early");
    });
    writeFileSync(`${dir}tsconfig.json`, JSON.stringify({ extends: "../../packages/rivlet/tsconfig.json", compilerOptions: { noEmit: true, declaration: false, rootDir: "../..", resolveJsonModule: true }, include: ["*.tsx"] }));
    try {
      execFileSync("node", [`${root}node_modules/typescript/bin/tsc`, "-p", dir], { encoding: "utf8" });
    } catch (error) {
      assert.fail(error.stdout);
    }
    rmSync(dir, { recursive: true, force: true });
  },
};

// ── Running them ────────────────────────────────────────────────────────────────────────────────

const server = await startServer();
SITE = server.address;
const browser = await launch();
try {
  await runAll(Object.fromEntries(Object.entries(tests).map(([name, run]) => [name, () => run(browser)])), process.argv[2]);
} finally {
  await browser.close();
  server.stop();
}
