// `RV2D`, the engine's draw commands, on a 2D canvas. `docs/format.md` lists them all.

export const MAGIC = 0x44325652;
export const VERSION = 2;
export const CAPS = ["butt", "round", "square"] as const;
export const JOINS = ["miter", "round", "bevel"] as const;

const colors = new Map<number, string>();

/** Canvas takes colours as text, and making the text is slow enough to be worth remembering. */
function css(rgba: number): string {
  let text = colors.get(rgba);
  if (text === undefined) {
    // Animated colours pass through many values. Start over before they pile up.
    if (colors.size > 512) colors.clear();
    text = `#${rgba.toString(16).padStart(8, "0")}`;
    colors.set(rgba, text);
  }
  return text;
}

type Gradients = Map<number, CanvasGradient>;

/** The canvas gradient for the one that starts at word `at`, made the first time it is seen. */
function gradient(ctx: CanvasRenderingContext2D, u: Uint32Array, f: Float32Array, at: number, radial: boolean, known: Gradients): CanvasGradient {
  const id = u[at]!;
  let made = known.get(id);
  if (!made) {
    const [a, b, c, d, e] = f.subarray(at + 1, at + 6) as unknown as [number, number, number, number, number];
    made = radial ? ctx.createRadialGradient(d, e, 0, a, b, c) : ctx.createLinearGradient(a, b, c, d);
    const first = at + (radial ? 7 : 6);
    for (let s = first; s < first + u[first - 1]! * 2; s += 2) made.addColorStop(f[s]!, css(u[s + 1]!));
    known.set(id, made);
  }
  return made;
}

/**
 * Carries out one `RV2D` frame. `gradients` remembers this document's gradients by their id, so give
 * the same map for every frame of a document.
 */
export function draw(ctx: CanvasRenderingContext2D, buffer: ArrayBuffer, start: number, byteLength: number, gradients: Gradients = new Map()): void {
  const end = byteLength >> 2;
  const u = new Uint32Array(buffer, start, end);
  const f = new Float32Array(buffer, start, end);
  if (u[0] !== MAGIC || u[1] !== VERSION) throw new Error("rivlet: not an RV2D frame");
  let i = 4;
  while (i < end) {
    switch (u[i++]) {
      case 1: ctx.save(); break;
      case 2: ctx.restore(); break;
      case 3: ctx.transform(f[i]!, f[i + 1]!, f[i + 2]!, f[i + 3]!, f[i + 4]!, f[i + 5]!); i += 6; break;
      case 4: ctx.globalAlpha = f[i++]!; break;
      case 5: ctx.beginPath(); break;
      case 6: ctx.moveTo(f[i]!, f[i + 1]!); i += 2; break;
      case 7: ctx.lineTo(f[i]!, f[i + 1]!); i += 2; break;
      case 8: ctx.quadraticCurveTo(f[i]!, f[i + 1]!, f[i + 2]!, f[i + 3]!); i += 4; break;
      case 9: ctx.bezierCurveTo(f[i]!, f[i + 1]!, f[i + 2]!, f[i + 3]!, f[i + 4]!, f[i + 5]!); i += 6; break;
      case 10: ctx.closePath(); break;
      case 11: ctx.fillStyle = css(u[i++]!); break;
      case 12: ctx.strokeStyle = css(u[i++]!); break;
      case 13: ctx.fillStyle = gradient(ctx, u, f, i, false, gradients); i += 6 + u[i + 5]! * 2; break;
      case 14: ctx.lineWidth = f[i]!; ctx.lineCap = CAPS[u[i + 1]!]!; ctx.lineJoin = JOINS[u[i + 2]!]!; i += 3; break;
      case 15: ctx.fill(u[i++] === 1 ? "evenodd" : "nonzero"); break;
      case 16: ctx.stroke(); break;
      case 17: ctx.fillStyle = gradient(ctx, u, f, i, true, gradients); i += 7 + u[i + 6]! * 2; break;
      case 18: ctx.strokeStyle = ctx.fillStyle; break;
      case 19: ctx.clip(u[i++] === 1 ? "evenodd" : "nonzero"); break;
      default: throw new Error(`rivlet: unknown command ${u[i - 1]} at word ${i - 1}`);
    }
  }
}

export type RivletFit = "contain" | "cover" | "fill";

/** Where a fitted artboard goes when there is space left over (or cut off), as fractions. */
const ALIGNMENTS = {
  topLeft: [0, 0], topCenter: [0.5, 0], topRight: [1, 0],
  centerLeft: [0, 0.5], center: [0.5, 0.5], centerRight: [1, 0.5],
  bottomLeft: [0, 1], bottomCenter: [0.5, 1], bottomRight: [1, 1],
} as const;

export type RivletAlignment = keyof typeof ALIGNMENTS;

/** The scale and offset that put a `width` × `height` artboard in a box. */
export function place(
  width: number, height: number, boxWidth: number, boxHeight: number,
  fit: RivletFit = "contain", alignment: RivletAlignment = "center",
): { sx: number; sy: number; x: number; y: number } {
  let sx = boxWidth / width;
  let sy = boxHeight / height;
  if (fit !== "fill") sx = sy = fit === "cover" ? Math.max(sx, sy) : Math.min(sx, sy);
  const [ax, ay] = ALIGNMENTS[alignment] ?? ALIGNMENTS.center;
  return { sx, sy, x: (boxWidth - width * sx) * ax, y: (boxHeight - height * sy) * ay };
}
