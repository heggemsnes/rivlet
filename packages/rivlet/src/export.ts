// Files that stand on their own: a frame as SVG, and an animation as one HTML page. Works in a
// browser and in Node. It is an entry of its own, so only those who export load it.

import { listenedInputs, hostInputs, type RivletDocument } from "./document.js";
import { CAPS, JOINS, MAGIC, VERSION } from "./rv2d.js";

export { hostInputs, listenedInputs, type RivletDocument };

type Matrix = readonly [number, number, number, number, number, number];
type Paint = { color: string; alpha: number };
type Attributes = Record<string, string | number | null | undefined>;
type Shape = { d: string; matrix: Matrix; look: Attributes };
type Group = { clip?: string; children: (Shape | Group)[] };

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };

/** `+ 0` turns -0 into 0. */
const tidy = (v: number, digits = 3): number => Math.round(v * 10 ** digits) / 10 ** digits + 0;
const escapeXml = (text: string): string => text.replace(/[&<>"]/g, (c) => ENTITIES[c]!);
const attributes = (all: Attributes): string =>
  Object.entries(all).map(([k, v]) => (v === null || v === undefined ? "" : ` ${k}="${escapeXml(String(v))}"`)).join("");
const times = ([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix =>
  [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
const transformOf = (m: Matrix): string | null =>
  m.every((v, i) => Math.abs(v - IDENTITY[i]!) < 1e-6) ? null : `matrix(${m.map((v) => tidy(v, 5)).join(" ")})`;

/** An rgba word as the two attributes that every SVG reader knows. */
const paint = (rgba: number): Paint => ({ color: `#${(rgba >>> 8).toString(16).padStart(6, "0")}`, alpha: (rgba & 255) / 255 });

// ── SVG ─────────────────────────────────────────────────────────────────────────────────────────

export type SvgOptions = {
  title?: string;
  /** What the ids in the file start with, so that several files can be put in the same page. */
  prefix?: string;
};

/** One `RV2D` frame, given as its bytes, as an SVG file. */
export function frameToSvg(frame: ArrayLike<number>, { title = "", prefix = "rivlet" }: SvgOptions = {}): string {
  // A copy, because the words must start on a whole word.
  const buffer = Uint8Array.from(frame).buffer;
  const u = new Uint32Array(buffer);
  const f = new Float32Array(buffer);
  if (u[0] !== MAGIC || u[1] !== VERSION) throw new Error("rivlet: not an RV2D frame");
  const [width, height] = [tidy(f[2]!), tidy(f[3]!)];

  const defs: string[] = [];
  const gradients = new Map<number, string>();
  const root: Group = { children: [] };
  const black = paint(0x000000ff);
  let now = { group: root, matrix: IDENTITY, alpha: 1, fill: black, stroke: black, line: {} as Attributes };
  const saved: (typeof now)[] = [];
  let d = "";
  let i = 4;
  const numbers = (from: number, n: number): number[] => Array.from(f.subarray(from, from + n), (v) => tidy(v));
  const points = (letter: string, n: number): void => {
    d += letter + numbers(i, n).join(" ");
    i += n;
  };

  /** Puts a gradient in <defs> the first time it is seen, and answers how to paint with it. */
  const gradient = (kind: string, id: number, where: Attributes, count: number): Paint => {
    let name = gradients.get(id);
    if (!name) {
      name = `${prefix}-g${gradients.size + 1}`;
      gradients.set(id, name);
      const stops = Array.from({ length: count }, (_, s) => {
        const { color, alpha } = paint(u[i + s * 2 + 1]!);
        return `<stop${attributes({ offset: tidy(f[i + s * 2]!, 4), "stop-color": color, "stop-opacity": alpha < 1 ? tidy(alpha) : null })}/>`;
      });
      defs.push(`<${kind}${attributes({ id: name, gradientUnits: "userSpaceOnUse", ...where })}>${stops.join("")}</${kind}>`);
    }
    i += count * 2;
    return { color: `url(#${name})`, alpha: 1 };
  };
  const painted = (kind: string, { color, alpha }: Paint): Attributes =>
    ({ [kind]: color, [`${kind}-opacity`]: alpha * now.alpha < 1 ? tidy(alpha * now.alpha) : null });

  while (i < u.length) {
    const op = u[i++];
    switch (op) {
      case 1: saved.push({ ...now }); break;
      case 2: now = saved.pop()!; break;
      case 3: now.matrix = times(now.matrix, Array.from(f.subarray(i, i + 6)) as unknown as Matrix); i += 6; break;
      case 4: now.alpha = f[i++]!; break;
      case 5: d = ""; break;
      case 6: points("M", 2); break;
      case 7: points("L", 2); break;
      case 8: points("Q", 4); break;
      case 9: points("C", 6); break;
      case 10: d += "Z"; break;
      case 11: now.fill = paint(u[i++]!); break;
      case 12: now.stroke = paint(u[i++]!); break;
      case 13: {
        const [id, count] = [u[i]!, u[i + 5]!];
        const [x1, y1, x2, y2] = numbers(i + 1, 4);
        i += 6;
        now.fill = gradient("linearGradient", id, { x1, y1, x2, y2 }, count);
        break;
      }
      case 14: now.line = { "stroke-width": tidy(f[i]!), "stroke-linecap": CAPS[u[i + 1]!], "stroke-linejoin": JOINS[u[i + 2]!] }; i += 3; break;
      case 15: {
        const rule = u[i++] === 1 ? "evenodd" : null;
        if (d) now.group.children.push({ d, matrix: now.matrix, look: { ...painted("fill", now.fill), "fill-rule": rule } });
        break;
      }
      case 16: {
        // The stroke of what was just filled goes on the same element.
        const last = now.group.children.at(-1);
        const look = { ...painted("stroke", now.stroke), ...now.line };
        if (last && "d" in last && last.d === d && last.matrix === now.matrix && !last.look["stroke"]) Object.assign(last.look, look);
        else if (d) now.group.children.push({ d, matrix: now.matrix, look: { fill: "none", ...look } });
        break;
      }
      case 17: {
        const [id, count] = [u[i]!, u[i + 6]!];
        const [cx, cy, r, fx, fy] = numbers(i + 1, 5);
        i += 7;
        now.fill = gradient("radialGradient", id, { cx, cy, r, fx: fx === cx ? null : fx, fy: fy === cy ? null : fy }, count);
        break;
      }
      case 18: now.stroke = now.fill; break;
      case 19: {
        const id = `${prefix}-c${defs.length + 1}`;
        const rule = u[i++] === 1 ? "evenodd" : null;
        defs.push(`<clipPath${attributes({ id })}><path${attributes({ d: d || "M0 0", transform: transformOf(now.matrix), "clip-rule": rule })}/></clipPath>`);
        const group: Group = { clip: id, children: [] };
        now.group.children.push(group);
        now.group = group;
        break;
      }
      default: throw new Error(`rivlet: unknown command ${op} at word ${i - 1}`);
    }
  }

  const write = (node: Shape | Group, indent: string): string => {
    if ("d" in node) return `${indent}<path${attributes({ d: node.d, transform: transformOf(node.matrix), ...node.look })}/>\n`;
    const inner = node.children.map((child) => write(child, `${indent}  `)).join("");
    return inner && `${indent}<g${attributes({ "clip-path": `url(#${node.clip})` })}>\n${inner}${indent}</g>\n`;
  };
  const body = root.children.map((child) => write(child, "  ")).join("");
  const label = title ? `  <title>${escapeXml(title)}</title>\n` : "";
  const shared = defs.length ? `  <defs>\n${defs.map((line) => `    ${line}\n`).join("")}  </defs>\n` : "";
  // `miter` limits differ: Canvas stops at 10, SVG at 4.
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none" stroke-miterlimit="10">\n${label}${shared}${body}</svg>\n`;
}

// ── HTML ────────────────────────────────────────────────────────────────────────────────────────

export type StandaloneOptions = {
  /** The text of a `.rivlet.json` file. */
  document: string;
  /** The source of `rivlet/standalone`. */
  script: string;
  /** The contents of `rivlet/wasm`. */
  wasm: Uint8Array;
  /** The page's colour. Default `"#f4f7fb"`. */
  background?: string;
};

function base64(bytes: Uint8Array): string {
  let text = "";
  // In pieces, because a call can only take so many arguments.
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

/** An animation as one HTML file that needs nothing else, not even a server. */
export function standaloneHtml({ document: text, script, wasm, background = "#f4f7fb" }: StandaloneOptions): string {
  const doc = JSON.parse(text) as RivletDocument;
  const { width, height } = doc.artboard;
  // Nothing in here may end the script it lies in.
  const data = JSON.stringify(doc).replace(/</g, "\\u003c");
  const source = script.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
  const title = escapeXml(doc.name || "Rivlet");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="icon" href="data:,">
<style>
  * { box-sizing: border-box; margin: 0; }
  body { display: grid; grid-template-rows: minmax(0, 1fr) auto; height: 100vh; height: 100dvh; background: ${escapeXml(background)}; font: 14px/1.4 system-ui, sans-serif; color: #101a2c; }
  main { display: grid; place-items: center; min-height: 0; padding: clamp(12px, 4vmin, 48px); container-type: size; }
  canvas { display: block; aspect-ratio: ${width} / ${height}; width: min(100cqw, 100cqh * ${tidy(width / height, 5)}); touch-action: manipulation; }
  form { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px 20px; padding: 12px 16px; background: #fff; border-top: 1px solid #d5ddea; }
  form:empty { display: none; }
  label { display: flex; align-items: center; gap: 8px; min-height: 32px; }
  button { min-height: 32px; padding: 0 14px; border: 0; border-radius: 6px; background: #101a2c; color: #fff; font: inherit; cursor: pointer; }
  button:hover { background: #2a3850; }
  :focus-visible { outline: 2px solid #1f6fd6; outline-offset: 2px; }
</style>
</head>
<body>
<main><canvas role="img" aria-label="${title}"></canvas></main>
<form></form>
<script type="application/json" id="document">${data}</script>
<script type="text/plain" id="wasm">${base64(wasm)}</script>
<script type="module">${source}</script>
</body>
</html>
`;
}
