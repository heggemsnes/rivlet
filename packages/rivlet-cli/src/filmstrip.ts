/** Renders an animation at some moments, beside each other in one PNG. */
import { Animation, type Ground } from "./engine.js";
import { encodePng } from "./png.js";
import { Problem } from "./problem.js";

export const BACKGROUNDS = ["light", "dark", "checker", "transparent"] as const;
export type Background = (typeof BACKGROUNDS)[number];

export type RenderOptions = {
  /** Milliseconds after the start, when the inputs are set. */
  times: number[];
  /** The longest side of each frame, in pixels. */
  size?: number;
  hover?: boolean;
  /** Triggers to fire at the start. */
  fire?: string[];
  inputs?: Record<string, boolean | number>;
  background?: Background;
};
export type FrameInfo = { timeMs: number; state: string; blendingFrom?: string; timeline: string | null; moving: boolean };
export type Filmstrip = { png: Buffer; width: number; height: number; frameWidth: number; frameHeight: number; frames: FrameInfo[]; notes: string[] };

/** The strip around the frames is a little darker than what is under them, so their edges show. */
const LOOKS: Record<Background, { strip: number; ink: string; ground: Ground }> = {
  light: { strip: 0xe6e9efff, ink: "#4a5364", ground: { even: 0xffffffff, odd: 0xffffffff, cell: 8 } },
  dark: { strip: 0x0a0c11ff, ink: "#9aa4b8", ground: { even: 0x1b1f29ff, odd: 0x1b1f29ff, cell: 8 } },
  checker: { strip: 0xe6e9efff, ink: "#4a5364", ground: { even: 0xffffffff, odd: 0xd9dde5ff, cell: 8 } },
  transparent: { strip: 0, ink: "#808a9c", ground: { even: 0, odd: 0, cell: 8 } },
};
const GAP = 8;
const LABEL_HEIGHT = 20;
const MAX_FRAMES = 60;
const MAX_TIME_MS = 600_000;
const MAX_PIXELS = 32_000_000;
export const DEFAULT_SIZE = 256;

export function renderFilmstrip(json: string, { times, size = DEFAULT_SIZE, hover = false, fire = [], inputs = {}, background = "light" }: RenderOptions): Filmstrip {
  const moments = [...new Set(times)].sort((a, b) => a - b);
  if (!moments.length || moments.length > MAX_FRAMES) throw new Problem(`give from 1 to ${MAX_FRAMES} times`);
  if (!moments.every((t) => t >= 0 && t <= MAX_TIME_MS)) throw new Problem(`times are milliseconds from 0 to ${MAX_TIME_MS}`);
  if (!Number.isInteger(size) || size < 8 || size > 4096) throw new Problem("the size must be a whole number from 8 to 4096");

  const animation = Animation.open(json);
  const notes = setInputs(animation, { hover, fire, inputs });
  const scale = size / Math.max(animation.width, animation.height);
  const [w, h] = [animation.width, animation.height].map((side) => Math.max(1, Math.round(side * scale))) as [number, number];
  const single = moments.length === 1;
  const width = single ? w : moments.length * (w + GAP) + GAP;
  const height = single ? h : h + GAP + LABEL_HEIGHT;
  if (width * height > MAX_PIXELS) throw new Problem(`${width} × ${height} pixels is too large a picture. Use fewer times or a smaller size`);

  const { strip, ink, ground } = LOOKS[background];
  const sheet = new Uint8Array(width * height * 4);
  flood(sheet, strip);

  let now = 0;
  animation.play(0);
  const frames = moments.map((timeMs, i): FrameInfo => {
    if (timeMs > now) animation.play(timeMs - now);
    now = timeMs;
    const left = single ? 0 : GAP + i * (w + GAP);
    paste(sheet, width, animation.pixels(w, h, ground), w, left, single ? 0 : GAP);
    const label = single ? undefined : drawLabel(`${Math.round(timeMs)}ms`, ink, w, strip);
    if (label) paste(sheet, width, label, w, left, GAP + h);
    const { state, blend, timeline, moving } = animation.info;
    return { timeMs, state, ...(blend && { blendingFrom: blend.from }), timeline, moving };
  });
  return { png: encodePng(width, height, sheet), width, height, frameWidth: w, frameHeight: h, frames, notes };
}

/** Sets what the animation is to react to. Answers what the user may have overlooked. */
export function setInputs(animation: Animation, { hover, fire, inputs }: { hover: boolean; fire: string[]; inputs: Record<string, boolean | number> }): string[] {
  const notes: string[] = [];
  const known = animation.info.inputs;
  const refuse = (name: string, kind: string): never => {
    const names = Object.keys(known);
    throw new Problem(`there is no ${kind} input "${name}". ${names.length ? `The inputs are ${names.join(", ")}` : "The file has no inputs"}`);
  };
  if (hover && !animation.hover()) notes.push("Hovering changes nothing: the file has no bool input isHovered, and no listeners.");
  for (const [name, value] of Object.entries(inputs)) {
    if (typeof value === "boolean") animation.setBool(name, value) || refuse(name, "bool");
    else animation.setNumber(name, value) || refuse(name, "number");
  }
  for (const name of fire) animation.fire(name) || refuse(name, "trigger");
  if (known["Visible"] === false && !("Visible" in inputs)) notes.push("The bool input Visible is false, as before the page is scrolled to the animation. Set it to true to see what comes then.");
  return notes;
}

function flood(sheet: Uint8Array, rgba: number): void {
  const pixel = [rgba >>> 24, (rgba >>> 16) & 255, (rgba >>> 8) & 255, rgba & 255];
  for (let i = 0; i < sheet.length; i++) sheet[i] = pixel[i & 3]!;
}

function paste(sheet: Uint8Array, sheetWidth: number, pixels: Uint8Array, width: number, left: number, top: number): void {
  const stride = width * 4;
  for (let y = 0; y * stride < pixels.length; y++) sheet.set(pixels.subarray(y * stride, (y + 1) * stride), ((top + y) * sheetWidth + left) * 4);
}

/** Lines on a grid that is 6 high, with how far each reaches to the right. */
const GLYPHS: Record<string, readonly [d: string, width: number]> = {
  0: ["M0 2C0 .7 .9 0 2 0S4 .7 4 2V4C4 5.3 3.1 6 2 6S0 5.3 0 4Z", 4],
  1: ["M.6 1.2L2.2 0V6", 2.2],
  2: ["M0 1.6C0 .6 .8 0 2 0S4 .7 4 1.7C4 3.2 0 4.4 0 6H4", 4],
  3: ["M.2 1C.6 .4 1.2 0 2 0C3.1 0 3.8 .6 3.8 1.5S3 2.9 1.6 2.9C3.1 2.9 4 3.5 4 4.5S3.1 6 2 6C1 6 .3 5.6 0 4.8", 4],
  4: ["M3 6V0L0 4.2H4", 4],
  5: ["M3.7 0H.6L.3 2.7C.8 2.4 1.3 2.2 2 2.2C3.2 2.2 4 3 4 4.1S3.2 6 2 6C1 6 .3 5.6 0 4.9", 4],
  6: ["M3.4 .3C1.4 0 0 1.8 0 4C0 5.2 .8 6 2 6S4 5.2 4 4.1S3.2 2.3 2 2.3S0 3 0 4", 4],
  7: ["M0 0H4L1.4 6", 4],
  8: ["M2 0C3.1 0 3.7 .6 3.7 1.4S3.1 2.8 2 2.8S.3 2.2 .3 1.4S.9 0 2 0ZM2 2.8C3.2 2.8 4 3.5 4 4.4S3.2 6 2 6S0 5.3 0 4.4S.8 2.8 2 2.8Z", 4],
  9: ["M.6 5.7C2.6 6 4 4.2 4 2C4 .8 3.2 0 2 0S0 .8 0 1.9S.8 3.7 2 3.7S4 3 4 2", 4],
  m: ["M0 6V2.3M0 3.5C.2 2.8 .8 2.3 1.5 2.3C2.3 2.3 2.7 2.8 2.7 3.6V6M2.7 3.6C2.9 2.8 3.5 2.3 4.2 2.3C5 2.3 5.4 2.8 5.4 3.6V6", 5.4],
  s: ["M2.8 2.9C2.5 2.5 2 2.3 1.5 2.3C.7 2.3 .2 2.7 .2 3.3C.2 4.6 3 3.7 3 5C3 5.6 2.4 6 1.5 6C.8 6 .3 5.7 0 5.3", 3],
};
const GLYPH_SCALE = 1.5;
const GLYPH_GAP = 1.7;

/** The time under a frame, drawn by the engine itself. Nothing when the frame is too narrow for it. */
function drawLabel(text: string, ink: string, width: number, ground: number): Uint8Array | undefined {
  let x = 0;
  const nodes = [...text].map((letter, i) => {
    const [d, reach] = GLYPHS[letter]!;
    const node = { id: `g${i}`, type: "path", d, transform: { x }, stroke: { color: ink, width: 0.9, cap: "round", join: "round" } };
    x += reach + GLYPH_GAP;
    return node;
  });
  const reach = (x - GLYPH_GAP) * GLYPH_SCALE;
  if (reach + 2 > width) return undefined;
  const label = {
    version: 1,
    artboard: { width, height: LABEL_HEIGHT },
    nodes: [{ id: "label", type: "group", transform: { x: (width - reach) / 2, y: 6, scaleX: GLYPH_SCALE, scaleY: GLYPH_SCALE }, children: nodes }],
  };
  return Animation.open(JSON.stringify(label)).pixels(width, LABEL_HEIGHT, { even: ground, odd: ground, cell: 8 });
}
