// Plays all the demo animations through the built wasm files without a browser, and checks every
// frame. Usage: bun scripts/smoke.mjs. Exits with 1 on the first failure.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FRAME, open } from "./harness.mjs";

const animations = new URL("../demo/animations/", import.meta.url);

const read = (name) => readFileSync(new URL(`${name}.rivlet.json`, animations), "utf8");

/** Coordinates only: interrupting must not make the picture jump. */
function jump(before, after) {
  if (before.length !== after.length) return 0; // another set of commands; nothing to compare one to one
  return before.reduce((most, v, i) => (Math.abs(v) < 2000 && Math.abs(after[i]) < 2000 ? Math.max(most, Math.abs(v - after[i])) : most), 0);
}

/** Presses the drawing in the middle, as a pointer does. */
const press = (p) => p.pointer(2, p.width / 2, p.height / 2);
/** The frame after an interruption moves no more than the one before it did, give or take a little. */
function smooth(p, change) {
  const earlier = p.frame();
  p.play(FRAME);
  const before = p.frame();
  change();
  p.play(FRAME);
  const [usual, now] = [jump(earlier, before), jump(before, p.frame())];
  assert.ok(now < usual * 1.25 + 3, `no jump when interrupted: ${now} after ${usual}`);
}

const scripts = {
  compass: (p) => {
    assert.equal(p.play(300), true, "the needle is never quite still");
    p.bool("isHovered", 1); p.play(350);
    assert.ok(p.used.has(18), "the arc is a stroke with a gradient");
    smooth(p, () => p.bool("isHovered", 0));
    p.play(1500);
    assert.deepEqual(p.path, ["idle", "hover", "settle", "idle"]);
    p.bool("isHovered", 1);
    assert.equal(p.play(1600), false, "rests on its bearing");
  },
  "paper-plane": (p) => {
    p.play(200);
    p.bool("isHovered", 1); p.play(500);
    p.fire("clickTrigger"); p.play(600);
    assert.equal(p.info.state, "launch");
    assert.ok(p.used.has(19), "the window cuts it off");
    p.bool("isHovered", 0); p.play(1000);
    assert.equal(p.info.state, "launch", "it comes home before anything else");
    p.play(600);
    assert.deepEqual(p.path, ["idle", "hover", "launch", "idle"]);
  },
  "theme-orb": (p) => {
    p.play(300);
    press(p); p.play(1500);
    assert.equal(p.info.inputs.isDark, true, "a press turns it on");
    press(p); p.play(1500);
    assert.equal(p.info.inputs.isDark, false, "and the next one off");
    assert.deepEqual(p.path, ["day", "dusk", "night", "dawn", "day"]);
    // The page may set the bool too, and change its mind in the middle.
    p.bool("isDark", 1); p.play(400);
    smooth(p, () => p.bool("isDark", 0));
    p.play(600);
    p.bool("isHovered", 1); p.play(300); press(p); p.play(1600);
    assert.deepEqual(p.path.slice(5), ["dusk", "day", "day-hover", "dusk", "night-hover"], "one frame passes through night");
  },
  bell: (p) => {
    assert.equal(p.play(100), false, "at rest until something happens");
    const idle = p.frame();
    p.bool("isHovered", 1); p.play(350);
    smooth(p, () => p.bool("isHovered", 0));
    assert.equal(p.play(600), false, "at rest again");
    assert.deepEqual(p.frame(), idle, "back exactly where it started");
    p.fire("clickTrigger"); p.play(200); p.fire("clickTrigger"); p.play(1950);
    p.bool("isHovered", 1); p.play(1800);
    p.fire("clickTrigger"); p.play(2000);
    assert.deepEqual(p.path, ["idle", "ring", "idle", "strike", "idle", "ring", "waiting", "strike", "waiting"]);
  },
  spark: (p) => {
    p.play(300);
    assert.ok([13, 17, 18, 19].every((op) => p.used.has(op)), "both kinds of gradient, on fills and strokes, and a clip");
    p.pointer(0, 160, 160); p.play(400);
    assert.equal(p.info.state, "hovered", "it listens for the pointer itself");
    p.pointer(2, 160, 160); p.play(300);
    assert.equal(p.info.state, "burst");
    p.play(700);
    p.bool("turbo", 1); p.play(300); p.bool("turbo", 0); p.play(300);
    smooth(p, () => p.pointer(1, 0, 0));
    p.play(400);
    assert.deepEqual(p.path, ["idle", "hovered", "burst", "hovered", "turbo", "hovered", "idle"]);
  },
  vinyl: (p) => {
    assert.equal(p.play(200), false, "the bars are hidden, so nothing moves");
    const calm = p.painted;
    p.bool("isHovered", 1); p.play(400);
    press(p);
    assert.equal(p.play(2000), true, "the record turns");
    assert.equal(p.info.inputs.isPlaying, true);
    assert.equal(p.painted, calm + 3, "three bars");
    smooth(p, () => press(p));
    p.play(400);
    assert.equal(p.info.state, "stopping");
    p.bool("isHovered", 0);
    assert.equal(p.play(800), false, "at rest again");
    assert.deepEqual(p.path, ["stopped", "cue", "starting", "playing", "stopping", "stopped"]);
  },
  rocket: (p) => {
    assert.equal(p.play(200), false, "hidden is at rest");
    assert.equal(p.info.inputs.Visible, false);
    p.bool("Visible", 1); p.play(2300);
    assert.ok([13, 17, 19].every((op) => p.used.has(op)), "a plume, a glow and a porthole");
    p.fire("clickTrigger"); p.play(900);
    assert.equal(p.info.state, "boost");
    p.fire("clickTrigger"); p.play(1700);
    p.bool("Visible", 0);
    assert.equal(p.play(600), false, "hidden is at rest");
    assert.deepEqual(p.path, ["hidden", "enter", "orbit", "boost", "orbit", "hidden"]);
  },
  bookmark: (p) => {
    assert.equal(p.play(100), false, "at rest until something happens");
    const idle = p.frame();
    p.bool("isHovered", 1); p.play(300);
    press(p); p.play(300);
    assert.ok(p.painted > 3, "the sparks are drawn");
    p.play(1000);
    assert.equal(p.info.inputs.saved, true);
    p.bool("isHovered", 0);
    assert.equal(p.play(1200), false, "saved is at rest too");
    press(p); p.play(1000);
    assert.deepEqual(p.frame(), idle, "back exactly where it started");
    assert.deepEqual(p.path, ["idle", "hover", "save", "saved-hover", "saved", "release", "idle"]);
  },
};

for (const file of ["rivlet-player.wasm", "rivlet-editor.wasm", "rivlet-render.wasm"]) {
  const { w, Player } = open(file);
  const files = readdirSync(animations).filter((f) => f.endsWith(".rivlet.json"));
  assert.equal(files.length, Object.keys(scripts).length);
  for (const [name, script] of Object.entries(scripts)) {
    const p = new Player(read(name));
    assert.ok(p.ok, p.text);
    const began = performance.now();
    script(p);
    const each = ((performance.now() - began) / p.frames) * 1000;
    console.log(`ok  ${file.padEnd(17)} ${name.padEnd(14)} ${String(p.frames).padStart(4)} frames  max ${String(p.longest).padStart(5)} B  ${each.toFixed(0).padStart(3)} µs each, checks included`);
    if (w.rivlet_export_json) {
      const again = new Player(p.export());
      assert.ok(again.ok, again.text);
      assert.equal(again.export(), p.export(), "export and import again is the same");
      again.close();
    }
    p.close();
  }

  // The clocks of two instances of one component, and a morph that stops at the right place.
  const nested = new Player(JSON.stringify({ version: 1, artboard: { width: 9, height: 9 }, components: [
    { id: "dot", width: 9, height: 9, nodes: [{ id: "d", type: "path", d: "M0 0H1V1Z", fill: "red" }],
      timelines: [{ id: "t", durationMs: 1000, loop: "loop", tracks: [{ nodeId: "d", property: "d", keyframes: [{ t: 0, value: "M0 0H1V1Z" }, { t: 1000, value: "M0 0H11V11H0Z" }] }] }] }],
    nodes: [{ id: "a", type: "instance", componentId: "dot" }, { id: "b", type: "instance", componentId: "dot", timeOffsetMs: 250, speed: 2 }] }));
  assert.ok(nested.ok, nested.text);
  w.rivlet_step(nested.h, 250);
  const right = (words, from) => Math.max(...words.slice(from, from + 40).filter((v) => v < 100));
  const words = nested.frame();
  assert.equal(nested.painted, 2);
  // A quarter of the way, and three quarters: 250 ms + 2 × 250 ms.
  const half = words.length / 2 + 2;
  assert.ok(Math.abs(right(words, 4) - 3.5) < 1e-3 && Math.abs(right(words, half) - 8.5) < 1e-3);
  assert.equal(w.rivlet_step(nested.h, 16), 1, "loops inside keep the document moving");
  nested.close();
  const itself = new Player('{"version":1,"artboard":{"width":9,"height":9},"components":[{"id":"a","width":1,"height":1,"nodes":[{"id":"i","type":"instance","componentId":"a"}]}],"nodes":[]}');
  assert.match(itself.text, /component "a": node "i": there is no component "a" before this one/);
  itself.close();
  console.log(`ok  ${file.padEnd(17)} nested clocks, morphing, and no component inside itself`);

  const broken = new Player('{"version":1,"name":"x","artboard":{"width":10,"height":10},"nodes":[{"id":"a","type":"blob"}]}');
  assert.equal(broken.ok, false);
  assert.match(broken.text, /node "a"/);
  assert.equal(w.rivlet_step(broken.h, FRAME), 0, "a broken document does nothing");
  assert.equal(w.rivlet_render(broken.h), 0);
  broken.close();

  // Many players share one engine, and loading over and over does not leak.
  const cycle = () => { for (let i = 0; i < 200; i++) { const p = new Player(read("theme-orb")); p.frame(); p.close(); } };
  cycle();
  const size = w.memory.buffer.byteLength;
  cycle();
  assert.equal(w.memory.buffer.byteLength, size, "memory stays the same");
  console.log(`ok  ${file.padEnd(17)} errors, destroy and memory (${size / 1024} KiB after 400 loads)`);

  if (w.rivlet_import_svg) {
    const p = new Player('<svg viewBox="0 0 24 24"><g transform="rotate(10 12 12)"><path d="M4 12h14" stroke="#f00" stroke-width="2"/><circle cx="12" cy="12" r="3"/></g></svg>', w.rivlet_import_svg);
    assert.ok(p.ok, p.text);
    p.frame();
    assert.equal(p.painted, 3, "a fill (black, as SVG has it) and a stroke, and the circle");
    p.close();
    const rich = new Player(`<svg viewBox="0 0 24 24"><defs><radialGradient id="r" gradientUnits="userSpaceOnUse" cx="12" cy="12" r="12"><stop stop-color="#fff"/><stop offset="1"/></radialGradient>
      <clipPath id="c"><circle cx="12" cy="12" r="9"/></clipPath></defs><g clip-path="url(#c)"><rect width="24" height="24" fill="url(#r)" stroke="url(#r)"/></g></svg>`, w.rivlet_import_svg);
    assert.equal(rich.text, "", "no warnings");
    rich.frame();
    assert.ok([17, 18, 19].every((op) => rich.used.has(op)), "a radial fill, a gradient stroke and a clip");
    rich.close();
    console.log(`ok  ${file.padEnd(17)} SVG import, with radialGradient and clipPath`);
  }
  if (w.rivlet_eval_timeline) {
    // A scrubbed frame is the frame that playing gives, for every timeline that a state plays.
    for (const name of Object.keys(scripts)) {
      const doc = JSON.parse(read(name));
      doc.stateMachine = undefined;
      for (const timeline of doc.timelines) {
        const alone = new Player(JSON.stringify({ ...doc, timelines: [{ ...timeline, loop: "once" }] }));
        const p = new Player(read(name));
        const index = doc.timelines.indexOf(timeline);
        for (let t = 0; t <= timeline.durationMs; t += 50) {
          if (t) w.rivlet_step(alone.h, 50);
          assert.equal(w.rivlet_eval_timeline(p.h, index, t), w.rivlet_render(alone.h));
          assert.deepEqual(p.frame(), alone.frame(), `${name} ${timeline.id} at ${t}`);
        }
        const bounds = p.bounds();
        assert.equal(bounds[0].matrix.length, 6);
        assert.ok(bounds.every((b) => [...b.matrix, ...b.pivot, ...(b.world ?? [])].every(Number.isFinite)));
        p.close();
        alone.close();
      }
    }
    console.log(`ok  ${file.padEnd(17)} scrubbing is the same as playing, and bounds`);
  }
}

// The command line: a page with everything inside, and a still picture in exactly the file's colours.
{
  const folder = mkdtempSync(join(tmpdir(), "rivlet-"));
  const save = (to, ...options) => {
    execFileSync(process.execPath, [fileURLToPath(new URL("export.mjs", import.meta.url)), fileURLToPath(new URL("compass.rivlet.json", animations)), join(folder, to), ...options]);
    return readFileSync(join(folder, to), "utf8");
  };
  try {
    // Without the transparency, which SVG has in an attribute of its own.
    const colours = (text) => [...new Set(text.match(/#[0-9a-f]{6}(?=([0-9a-f]{2})?\b)/g))].sort();
    assert.deepEqual(colours(save("still.svg", "--time-ms", "250", "--hover")), colours(read("compass")));
    assert.match(save("page.html"), /^<!doctype html>[^]*<canvas/);
  } finally {
    rmSync(folder, { recursive: true });
  }
  console.log("ok  scripts/export.mjs");
}
