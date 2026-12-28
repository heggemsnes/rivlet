/** Plays a document in the real engine, without a browser, and checks every frame it draws. */
import { readFileSync } from "node:fs";

const FRAME = 1000 / 60;
const MAGIC = 0x44325652;
/** Words after each command, by opcode. The stops of a gradient come on top. */
const WORDS: Record<number, number> = { 1: 0, 2: 0, 3: 6, 4: 1, 5: 0, 6: 2, 7: 2, 8: 4, 9: 6, 10: 0, 11: 1, 12: 1, 13: 6, 14: 3, 15: 1, 16: 0, 17: 7, 18: 0, 19: 1 };

type Engine = Record<string, (...args: unknown[]) => number> & { memory: WebAssembly.Memory };

const bytes = readFileSync(new URL("../../rivlet/dist/rivlet-player.wasm", import.meta.url));
const engine = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports as unknown as Engine;
const call = (name: string, ...args: unknown[]): number => engine[name]!(...args);

function lend<T>(text: string, use: (at: number, length: number) => T): T {
  const data = new TextEncoder().encode(text);
  const at = call("rivlet_alloc", data.length) >>> 0;
  new Uint8Array(engine.memory.buffer, at, data.length).set(data);
  const answer = use(at, data.length);
  call("rivlet_free", at, data.length);
  return answer;
}

export type Frame = { ops: number[]; points: [number, number][]; fills: string[]; strokes: string[]; alphas: number[] };

export class Player {
  private readonly handle: unknown;
  constructor(document: object) {
    this.handle = lend(JSON.stringify(document), (at, length) => call("rivlet_load_json", at, length));
    if (call("rivlet_ok", this.handle) !== 1) throw new Error(`the engine refused the document: ${this.text()}`);
  }
  private text(): string {
    return new TextDecoder().decode(new Uint8Array(engine.memory.buffer, call("rivlet_text_ptr", this.handle) >>> 0, call("rivlet_text_len", this.handle)));
  }
  get state(): string {
    call("rivlet_state_info_json", this.handle);
    return JSON.parse(this.text()).state;
  }
  bool(name: string, value: boolean): void {
    if (lend(name, (at, n) => call("rivlet_set_bool", this.handle, at, n, value ? 1 : 0)) !== 1) throw new Error(`no bool ${name}`);
  }
  number(name: string, value: number): void {
    if (lend(name, (at, n) => call("rivlet_set_number", this.handle, at, n, value)) !== 1) throw new Error(`no number ${name}`);
  }
  fire(name: string): void {
    if (lend(name, (at, n) => call("rivlet_fire_trigger", this.handle, at, n)) !== 1) throw new Error(`no trigger ${name}`);
  }
  pointer(kind: "enter" | "leave" | "down" | "up", x: number, y: number): void {
    call("rivlet_pointer_event", this.handle, { enter: 0, leave: 1, down: 2, up: 3 }[kind], x, y);
  }
  /** Goes on by `ms`, one frame at a time, and checks each. */
  play(ms: number): Frame {
    let frame = this.frame();
    for (let left = ms; left > 1e-6; left -= FRAME) {
      call("rivlet_step", this.handle, Math.min(FRAME, left));
      frame = this.frame();
    }
    return frame;
  }
  /** What is drawn now, in the coordinates of the artboard. */
  frame(): Frame {
    const length = call("rivlet_render", this.handle);
    const at = call("rivlet_cmd_ptr", this.handle) >>> 0;
    const u = new Uint32Array(engine.memory.buffer, at, length / 4);
    const f = new Float32Array(engine.memory.buffer, at, length / 4);
    if (u[0] !== MAGIC || u[1] !== 2) throw new Error("not an RV2D frame");
    const frame: Frame = { ops: [], points: [], fills: [], strokes: [], alphas: [] };
    const stack: number[][] = [];
    let m = [1, 0, 0, 1, 0, 0];
    let i = 4;
    while (i < u.length) {
      const op = u[i]!;
      if (!(op in WORDS)) throw new Error(`unknown command ${op}`);
      const size = WORDS[op]! + (op === 13 || op === 17 ? u[i + WORDS[op]!]! * 2 : 0);
      if (i + size + 1 > u.length) throw new Error("a command is cut short");
      const v = Array.from(f.subarray(i + 1, i + 1 + size));
      if ([3, 4, 6, 7, 8, 9].includes(op) && !v.every(Number.isFinite)) throw new Error("a number is not finite");
      if (op === 1) stack.push(m);
      if (op === 2) m = stack.pop() ?? fail("a restore without a save");
      if (op === 3) m = multiply(m, v);
      if (op === 4) frame.alphas.push(v[0]!);
      if (op >= 6 && op <= 9) for (let k = 0; k < v.length; k += 2) frame.points.push([m[0]! * v[k]! + m[2]! * v[k + 1]! + m[4]!, m[1]! * v[k]! + m[3]! * v[k + 1]! + m[5]!]);
      if (op === 11) frame.fills.push(color(u[i + 1]!));
      if (op === 12) frame.strokes.push(color(u[i + 1]!));
      frame.ops.push(op);
      i += size + 1;
    }
    if (i !== u.length || stack.length > 0) throw new Error("the frame does not add up");
    return frame;
  }
}

const fail = (why: string): never => {
  throw new Error(why);
};
const color = (rgba: number): string => `#${rgba.toString(16).padStart(8, "0")}`;
const multiply = (m: number[], n: number[]): number[] => [
  m[0]! * n[0]! + m[2]! * n[1]!, m[1]! * n[0]! + m[3]! * n[1]!, m[0]! * n[2]! + m[2]! * n[3]!, m[1]! * n[2]! + m[3]! * n[3]!,
  m[0]! * n[4]! + m[2]! * n[5]! + m[4]!, m[1]! * n[4]! + m[3]! * n[5]! + m[5]!,
];

/** The box around everything in the frame. */
export function bounds({ points }: Frame): { left: number; top: number; right: number; bottom: number } {
  const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])];
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}
