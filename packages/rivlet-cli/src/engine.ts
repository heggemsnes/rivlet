/** The Blood engine in `rivlet-render.wasm`, the same that plays animations on the web. */
import { readFileSync } from "node:fs";
import { Problem } from "./problem.js";

/** `wasm/exports.blood`, `editor.blood` and `render.blood` explain each of these. */
type Exports = {
  memory: WebAssembly.Memory;
  rivlet_alloc(size: number): number;
  rivlet_free(at: number, size: number): void;
  rivlet_load_json(at: number, length: number): bigint;
  rivlet_import_svg(at: number, length: number): bigint;
  rivlet_export_json(handle: bigint): void;
  rivlet_ok(handle: bigint): number;
  rivlet_set_bool(handle: bigint, at: number, length: number, value: number): number;
  rivlet_set_number(handle: bigint, at: number, length: number, value: number): number;
  rivlet_fire_trigger(handle: bigint, at: number, length: number): number;
  rivlet_pointer_event(handle: bigint, kind: number, x: number, y: number): void;
  rivlet_has_listeners(handle: bigint): number;
  rivlet_step(handle: bigint, ms: number): number;
  rivlet_render(handle: bigint): number;
  rivlet_cmd_ptr(handle: bigint): number;
  rivlet_raster(handle: bigint, at: number, length: number, width: number, height: number, even: number, odd: number, cell: number): number;
  rivlet_artboard_width(handle: bigint): number;
  rivlet_artboard_height(handle: bigint): number;
  rivlet_state_info_json(handle: bigint): void;
  rivlet_text_ptr(handle: bigint): number;
  rivlet_text_len(handle: bigint): number;
};

/** What lies under a drawing: squares of `cell` pixels in two colours, as 0xRRGGBBAA. */
export type Ground = { even: number; odd: number; cell: number };

export type StateInfo = {
  state: string;
  timeline: string | null;
  clock: number;
  moving: boolean;
  blend: { from: string; progress: number } | null;
  inputs: Record<string, boolean | number | null>;
};

const FRAME_MS = 1000 / 60;

/** Reads a file that lies beside the program. */
export const beside = (name: string): Buffer<ArrayBuffer> => readFileSync(new URL(`./${name}`, import.meta.url));

let module: WebAssembly.Module | undefined;

/** One open document. Each has an engine of its own, so a crash in one never harms another. */
export class Animation {
  readonly width: number;
  readonly height: number;

  private constructor(private readonly wasm: Exports, private readonly handle: bigint) {
    if (wasm.rivlet_ok(handle) !== 1) throw new Problem(this.text());
    this.width = wasm.rivlet_artboard_width(handle);
    this.height = wasm.rivlet_artboard_height(handle);
  }

  /** Opens a `.rivlet.json`. Throws the engine's own message when it is not valid. */
  static open(json: string): Animation {
    return Animation.start((wasm) => lend(wasm, json, wasm.rivlet_load_json));
  }

  static fromSvg(svg: string): { animation: Animation; warnings: string[] } {
    const animation = Animation.start((wasm) => lend(wasm, svg, wasm.rivlet_import_svg));
    return { animation, warnings: animation.text().split("\n").filter(Boolean) };
  }

  private static start(load: (wasm: Exports) => bigint): Animation {
    module ??= new WebAssembly.Module(beside("rivlet-render.wasm"));
    const wasm = new WebAssembly.Instance(module).exports as unknown as Exports;
    return guarded(() => new Animation(wasm, load(wasm)));
  }

  private text(): string {
    const at = this.wasm.rivlet_text_ptr(this.handle) >>> 0;
    return new TextDecoder().decode(new Uint8Array(this.wasm.memory.buffer, at, this.wasm.rivlet_text_len(this.handle)));
  }

  /** The document as the engine writes it. */
  toJson(): string {
    this.wasm.rivlet_export_json(this.handle);
    return this.text();
  }

  get info(): StateInfo {
    this.wasm.rivlet_state_info_json(this.handle);
    return JSON.parse(this.text()) as StateInfo;
  }

  /** These three answer whether there is such an input. */
  setBool(name: string, value: boolean): boolean {
    return lend(this.wasm, name, (at, n) => this.wasm.rivlet_set_bool(this.handle, at, n, value ? 1 : 0)) === 1;
  }
  setNumber(name: string, value: number): boolean {
    return lend(this.wasm, name, (at, n) => this.wasm.rivlet_set_number(this.handle, at, n, value)) === 1;
  }
  fire(name: string): boolean {
    return lend(this.wasm, name, (at, n) => this.wasm.rivlet_fire_trigger(this.handle, at, n)) === 1;
  }

  /** Puts the pointer in the middle, as a page would. Answers whether anything can notice. */
  hover(): boolean {
    if (this.setBool("isHovered", true)) return true;
    this.wasm.rivlet_pointer_event(this.handle, 0, this.width / 2, this.height / 2);
    return this.wasm.rivlet_has_listeners(this.handle) === 1;
  }

  /** Plays on for `ms`, a frame at a time as on a screen. 0 lets the inputs take effect. */
  play(ms: number): void {
    guarded(() => {
      let left = ms;
      do {
        this.wasm.rivlet_step(this.handle, Math.min(left, FRAME_MS));
        left -= FRAME_MS;
      } while (left > 1e-6);
    });
  }

  /** The current frame as `RV2D` draw commands. */
  commands(): Uint8Array {
    const length = this.wasm.rivlet_render(this.handle);
    return new Uint8Array(this.wasm.memory.buffer, this.wasm.rivlet_cmd_ptr(this.handle) >>> 0, length).slice();
  }

  /** The current frame as RGBA pixels, not premultiplied. */
  pixels(width: number, height: number, { even, odd, cell }: Ground): Uint8Array {
    return guarded(() => {
      const length = width * height * 4;
      const at = this.wasm.rivlet_alloc(length) >>> 0;
      if (at === 0) throw new Problem("there is not enough memory for a picture of that size");
      try {
        if (this.wasm.rivlet_raster(this.handle, at, length, width, height, even, odd, cell) !== 1) throw new Error("the engine could not draw the frame");
        return new Uint8Array(this.wasm.memory.buffer, at, length).slice();
      } finally {
        this.wasm.rivlet_free(at, length);
      }
    });
  }
}

function lend<T>(wasm: Exports, text: string, use: (at: number, length: number) => T): T {
  const bytes = new TextEncoder().encode(text);
  const at = wasm.rivlet_alloc(bytes.length) >>> 0;
  new Uint8Array(wasm.memory.buffer, at, bytes.length).set(bytes);
  const answer = use(at, bytes.length);
  wasm.rivlet_free(at, bytes.length);
  return answer;
}

/** A trap in wasm says only "unreachable", which helps nobody. */
function guarded<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof WebAssembly.RuntimeError) throw new Error(`the engine stopped on this file (${error.message}). This is a bug in Rivlet.`);
    throw error;
  }
}
