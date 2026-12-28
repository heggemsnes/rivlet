// Opens a built wasm file without a browser and checks each frame it draws. Used by the scripts
// that test.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
export const FRAME = 1000 / 60;
/** Words after each command, by opcode. A gradient's stops come on top. */
const WORDS = { 1: 0, 2: 0, 3: 6, 4: 1, 5: 0, 6: 2, 7: 2, 8: 4, 9: 6, 10: 0, 11: 1, 12: 1, 13: 6, 14: 3, 15: 1, 16: 0, 17: 7, 18: 0, 19: 1 };

const FILES = { "rivlet-player.wasm": "packages/rivlet/dist/rivlet-player.wasm", "rivlet-editor.wasm": "build/rivlet-editor.wasm", "rivlet-render.wasm": "packages/rivlet-cli/dist/rivlet-render.wasm" };

export function open(file) {
  const module = new WebAssembly.Module(readFileSync(new URL(FILES[file], root)));
  assert.deepEqual(WebAssembly.Module.imports(module), [], `${file} imports nothing`);
  const w = new WebAssembly.Instance(module).exports;
  const lend = (text, use) => {
    const bytes = new TextEncoder().encode(text);
    const at = w.rivlet_alloc(bytes.length) >>> 0;
    new Uint8Array(w.memory.buffer, at, bytes.length).set(bytes);
    const answer = use(at, bytes.length);
    w.rivlet_free(at, bytes.length);
    return answer;
  };
  const text = (h) => new TextDecoder().decode(new Uint8Array(w.memory.buffer, w.rivlet_text_ptr(h) >>> 0, w.rivlet_text_len(h)));

  class Player {
    frames = 0;
    longest = 0;
    path = [];
    constructor(json, load = w.rivlet_load_json) {
      this.h = lend(json, load);
      this.ok = w.rivlet_ok(this.h) === 1;
      this.text = text(this.h);
      this.width = this.ok ? w.rivlet_artboard_width(this.h) : 0;
      this.height = this.ok ? w.rivlet_artboard_height(this.h) : 0;
    }
    bool(name, value) { assert.equal(lend(name, (p, n) => w.rivlet_set_bool(this.h, p, n, value)), 1, `has the bool ${name}`); }
    fire(name) { assert.equal(lend(name, (p, n) => w.rivlet_fire_trigger(this.h, p, n)), 1, `has the trigger ${name}`); }
    pointer(kind, x, y) { w.rivlet_pointer_event(this.h, kind, x, y); }
    get info() { w.rivlet_state_info_json(this.h); return JSON.parse(text(this.h)); }
    bounds() { w.rivlet_node_bounds_json(this.h); return JSON.parse(text(this.h)); }
    export() { w.rivlet_export_json(this.h); return text(this.h); }
    /** Plays for `ms` and checks each frame. Answers whether it is still moving. */
    play(ms) {
      let moving = true;
      for (let t = 0; t < ms; t += FRAME) {
        moving = w.rivlet_step(this.h, FRAME) === 1;
        const { state } = this.info;
        if (this.path.at(-1) !== state) this.path.push(state);
        this.frame();
      }
      return moving;
    }
    /** One frame as bytes. Not by way of numbers: some colours are NaN as floats, and would be lost. */
    bytes() {
      const length = w.rivlet_render(this.h);
      return new Uint8Array(w.memory.buffer, w.rivlet_cmd_ptr(this.h) >>> 0, length).slice();
    }
    /** One frame as RGBA pixels over a colour, from the module that can draw. */
    pixels(width, height, ground) {
      const length = width * height * 4;
      const at = w.rivlet_alloc(length) >>> 0;
      assert.equal(w.rivlet_raster(this.h, at, length, width, height, ground, ground, 8), 1, "drawn");
      const copy = new Uint8Array(w.memory.buffer, at, length).slice();
      w.rivlet_free(at, length);
      return copy;
    }
    /** One frame as numbers, with every command checked. */
    frame() {
      const bytes = w.rivlet_render(this.h);
      const at = w.rivlet_cmd_ptr(this.h) >>> 0;
      assert.equal(bytes, w.rivlet_cmd_len(this.h));
      assert.equal(at % 4, 0, "aligned");
      const u = new Uint32Array(w.memory.buffer, at, bytes / 4);
      const f = new Float32Array(w.memory.buffer, at, bytes / 4);
      assert.equal(u[0], 0x44325652, "magic");
      assert.equal(u[1], 2, "version");
      assert.equal(f[2], w.rivlet_artboard_width(this.h));
      let [i, depth, painted, drawing] = [4, 0, 0, false];
      let gradient = false;
      const [used, ids] = [new Set(), new Set()];
      while (i < u.length) {
        const op = u[i];
        assert.ok(op in WORDS, `known command ${op} at word ${i}`);
        const n = WORDS[op] + (op === 13 || op === 17 ? u[i + WORDS[op]] * 2 : 0);
        assert.ok(i + n < u.length, "whole command");
        if ([3, 4, 6, 7, 8, 9].includes(op)) for (let k = 1; k <= n; k++) assert.ok(Number.isFinite(f[i + k]), "finite number");
        if (op === 1) depth++;
        if (op === 2) assert.ok(--depth >= 0, "a RESTORE for each SAVE");
        if (op === 5) drawing = false;
        if (op === 6) drawing = true;
        if (op >= 7 && op <= 10) assert.ok(drawing, "a path starts with a MOVE_TO");
        if (op === 15 || op === 16) painted++;
        if (op === 17) assert.ok(f[i + 4] > 0, "a radial gradient has a radius");
        if (op === 18) assert.ok(gradient, "a gradient to stroke with");
        if (op === 19) assert.ok(depth > 0, "a RESTORE ends the clip");
        gradient = op === 13 || op === 17;
        if (gradient) assert.ok(!ids.has(u[i + 1]) && ids.add(u[i + 1]), "an id for each gradient");
        used.add(op);
        i += n + 1;
      }
      assert.equal(i, u.length);
      assert.equal(depth, 0, "SAVE and RESTORE in pairs");
      this.frames++;
      this.longest = Math.max(this.longest, bytes);
      this.painted = painted;
      /** The commands in this frame. */
      this.used = used;
      return Array.from(f);
    }
    close() { w.rivlet_destroy(this.h); assert.equal(w.rivlet_ok(this.h), 0, "gone after destroy"); }
  }
  return { w, Player };
}
