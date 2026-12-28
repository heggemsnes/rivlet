// The full Rivlet engine, `rivlet-editor.wasm`. What the editor shows comes from here and is drawn by
// the player's own `draw`, so it cannot differ from what a website shows.
import { draw } from "../../rivlet.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
/** Past the last timeline, which the engine reads as the design without any timeline. */
const NO_TIMELINE = 0xffffffff;
let wasm;

export async function startEngine() {
  const response = await fetch(new URL("../../rivlet-editor.wasm", import.meta.url));
  if (!response.ok) throw new Error(`The engine could not be loaded (${response.status}). Run "bun run build" first.`);
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
  wasm = instance.exports;
}

function lend(text, use) {
  const bytes = encoder.encode(text);
  const at = wasm.rivlet_alloc(bytes.length) >>> 0;
  new Uint8Array(wasm.memory.buffer, at, bytes.length).set(bytes);
  try {
    return use(at, bytes.length);
  } finally {
    wasm.rivlet_free(at, bytes.length);
  }
}

/** One open document. Throws the engine's own message when it is not valid. */
export class Instance {
  #handle;
  #gradients = new Map();

  constructor(text, load = wasm.rivlet_load_json) {
    this.#handle = lend(text, load);
    if (wasm.rivlet_ok(this.#handle)) return;
    const why = this.#text();
    this.close();
    throw new Error(why);
  }

  static fromSvg(svg) {
    const it = new Instance(svg, wasm.rivlet_import_svg);
    it.warnings = it.#text().split("\n").filter(Boolean);
    return it;
  }

  #text() {
    return decoder.decode(new Uint8Array(wasm.memory.buffer, wasm.rivlet_text_ptr(this.#handle) >>> 0, wasm.rivlet_text_len(this.#handle)));
  }

  /** Poses timeline number `index` at `time` ms. -1 is the design as drawn. */
  pose(index, time) {
    wasm.rivlet_eval_timeline(this.#handle, index < 0 ? NO_TIMELINE : index, time);
  }

  /** Every visible node of the last pose, by id. */
  bounds() {
    wasm.rivlet_node_bounds_json(this.#handle);
    return new Map(JSON.parse(this.#text()).map((b) => [b.id, b]));
  }

  /** The animated values of node number `index` in the last pose. */
  props(index) {
    wasm.rivlet_node_props_json(this.#handle, index);
    return JSON.parse(this.#text());
  }

  /** The number of the topmost shape at a point on the artboard, or -1. */
  pick(x, y) {
    return wasm.rivlet_pick(this.#handle, x, y);
  }

  // The state machine

  step(ms) {
    const moving = wasm.rivlet_step(this.#handle, ms) === 1;
    wasm.rivlet_render(this.#handle);
    return moving;
  }

  setBool(name, value) {
    lend(name, (at, n) => wasm.rivlet_set_bool(this.#handle, at, n, value ? 1 : 0));
  }

  setNumber(name, value) {
    lend(name, (at, n) => wasm.rivlet_set_number(this.#handle, at, n, value));
  }

  fire(name) {
    lend(name, (at, n) => wasm.rivlet_fire_trigger(this.#handle, at, n));
  }

  /** `kind`: 0 move, 1 leave, 2 down, 3 up. */
  pointer(kind, x, y) {
    wasm.rivlet_pointer_event(this.#handle, kind, x, y);
  }

  get info() {
    wasm.rivlet_state_info_json(this.#handle);
    return JSON.parse(this.#text());
  }

  /** The document as the engine writes it: checked, and without what equals its default. */
  toJSON() {
    wasm.rivlet_export_json(this.#handle);
    return JSON.parse(this.#text());
  }

  /** The commands of the last pose or step, as a copy. */
  frame() {
    return new Uint8Array(wasm.memory.buffer, wasm.rivlet_cmd_ptr(this.#handle) >>> 0, wasm.rivlet_cmd_len(this.#handle)).slice();
  }

  /** Draws the last pose or step. */
  draw(ctx) {
    draw(ctx, wasm.memory.buffer, wasm.rivlet_cmd_ptr(this.#handle) >>> 0, wasm.rivlet_cmd_len(this.#handle), this.#gradients);
  }

  close() {
    wasm.rivlet_destroy(this.#handle);
  }
}

/** How far `ease` has come at the fraction `p` of a segment that lasts `duration` ms. */
export function easeAt(ease, p, duration) {
  if (ease === "hold") return wasm.rivlet_ease(1, 0, 0, 0, 0, p, duration);
  if (ease?.cubicBezier) return wasm.rivlet_ease(2, ...ease.cubicBezier, p, duration);
  if (ease?.spring) return wasm.rivlet_ease(3, ease.spring.stiffness, ease.spring.damping, 0, 0, p, duration);
  return p;
}
