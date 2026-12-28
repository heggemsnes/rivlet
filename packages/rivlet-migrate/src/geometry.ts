/** Matrices, outlines and path data. */

export type Point = readonly [number, number];
/** In SVG order: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type Matrix = readonly [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const DEGREES = 180 / Math.PI;

/** `m` after `n`: applies `n` first. */
export const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

export const translation = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];

/** Translate, then rotate (radians), then scale. */
export function compose(x: number, y: number, rotation: number, scaleX: number, scaleY: number): Matrix {
  const [cos, sin] = [Math.cos(rotation), Math.sin(rotation)];
  return [cos * scaleX, sin * scaleX, -sin * scaleY, cos * scaleY, x, y];
}

/** Undefined for a matrix that flattens everything onto a line. */
export function inverse(m: Matrix): Matrix | undefined {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!(Math.abs(det) > 1e-9)) return undefined;
  const [a, b, c, d] = [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det];
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

export const apply = (m: Matrix, [x, y]: Point): Point => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

export const isIdentity = (m: Matrix): boolean => m.every((v, i) => Math.abs(v - IDENTITY[i]!) < 1e-6);

/** The transform with its pivot at 0 that gives `m`. Any matrix that can be inverted has one. */
export function decompose(m: Matrix): { x: number; y: number; rotation: number; skewX: number; scaleX: number; scaleY: number } {
  const [a, b, c, d, x, y] = m;
  // Mirrors stay mirrors; below they would become a half turn and a flip.
  if (Math.abs(b) < 1e-9 && Math.abs(c) < 1e-9) return { x, y, rotation: 0, skewX: 0, scaleX: a, scaleY: d };
  const scaleX = Math.hypot(a, b);
  if (scaleX < 1e-9) return { x, y, rotation: Math.atan2(-c, d) * DEGREES, skewX: 0, scaleX: 0, scaleY: Math.hypot(c, d) };
  const scaleY = (a * d - b * c) / scaleX;
  const shear = (a * c + b * d) / scaleX;
  const skewX = Math.abs(shear) < 1e-9 || Math.abs(scaleY) < 1e-9 ? 0 : Math.atan(shear / scaleY) * DEGREES;
  return { x, y, rotation: Math.atan2(b, a) * DEGREES, skewX, scaleX, scaleY };
}

// Outlines

/** One subpath as cubics: the start, then two control points and an end for each piece. */
export type Contour = { closed: boolean; points: readonly number[] };
export type Outline = readonly Contour[];
/** What of an outline stays the same while its points move. */
export type Layout = readonly { closed: boolean; size: number }[];

export const layoutOf = (outline: Outline): Layout => outline.map(({ closed, points }) => ({ closed, size: points.length }));
export const pointsOf = (outline: Outline): number[] => outline.flatMap(({ points }) => points);

export function outlineFrom(layout: Layout, points: readonly number[]): Outline {
  let at = 0;
  return layout.map(({ closed, size }) => ({ closed, points: points.slice(at, (at += size)) }));
}

export type Vertex = { at: Point; in?: Point | undefined; out?: Point | undefined };

const third = (from: Point, to: Point): Point => [from[0] + (to[0] - from[0]) / 3, from[1] + (to[1] - from[1]) / 3];

/** `in` and `out` are the control points themselves, not relative to the vertex. */
export function contour(vertices: readonly Vertex[], closed: boolean): Contour {
  const first = vertices[0];
  if (!first) return { closed, points: [] };
  const points = [...first.at];
  const piece = (from: Vertex, to: Vertex): void => {
    // A piece without control points has them at its thirds, which is also how the engine morphs a line.
    if (from.out || to.in) points.push(...(from.out ?? from.at), ...(to.in ?? to.at), ...to.at);
    else points.push(...third(from.at, to.at), ...third(to.at, from.at), ...to.at);
  };
  for (let i = 1; i < vertices.length; i++) piece(vertices[i - 1]!, vertices[i]!);
  if (closed && vertices.length > 1) piece(vertices.at(-1)!, first);
  return { closed, points };
}

export function transformOutline(outline: Outline, m: Matrix): Outline {
  if (isIdentity(m)) return outline;
  return outline.map(({ closed, points }) => {
    const out: number[] = [];
    for (let i = 0; i < points.length; i += 2) out.push(...apply(m, [points[i]!, points[i + 1]!]));
    return { closed, points: out };
  });
}

export function reverseContour({ closed, points }: Contour): Contour {
  const out: number[] = [];
  for (let i = points.length - 2; i >= 0; i -= 2) out.push(points[i]!, points[i + 1]!);
  return { closed, points: out };
}

/** Twice the area inside the corners; the sign says which way around the contour goes. */
export function winding({ points }: Contour): number {
  let area = 0;
  const corners: Point[] = [];
  for (let i = 0; i < points.length; i += 2) corners.push([points[i]!, points[i + 1]!]);
  corners.forEach(([x, y], i) => {
    const [nx, ny] = corners[(i + 1) % corners.length]!;
    area += x * ny - nx * y;
  });
  return area;
}

/** Turns every contour the same way around, so that together they cover what any of them covers. */
export const union = (outline: Outline): Outline => outline.map((c) => (winding(c) < 0 ? reverseContour(c) : c));

const KAPPA = 0.5522847498;

/** From the top, clockwise, which is where After Effects and Rive both start. */
export function ellipse(cx: number, cy: number, rx: number, ry: number): Contour {
  const [kx, ky] = [rx * KAPPA, ry * KAPPA];
  return contour(
    [
      { at: [cx, cy - ry], in: [cx - kx, cy - ry], out: [cx + kx, cy - ry] },
      { at: [cx + rx, cy], in: [cx + rx, cy - ky], out: [cx + rx, cy + ky] },
      { at: [cx, cy + ry], in: [cx + kx, cy + ry], out: [cx - kx, cy + ry] },
      { at: [cx - rx, cy], in: [cx - rx, cy + ky], out: [cx - rx, cy - ky] },
    ],
    true,
  );
}

/** The engine takes no larger numbers, and only damaged files have them. */
export const LARGEST = 1e9;

/** `round` numbers have at most `digits` decimals and never print as `-0` or `1e-7`. */
export function round(value: number, digits = 3): number {
  const scale = 10 ** digits;
  return Math.min(LARGEST, Math.max(-LARGEST, Math.round(value * scale) / scale)) + 0;
}

/** SVG path data. Straight pieces are written as lines. */
export function pathData(outline: Outline, digits = 2): string {
  let d = "";
  const write = (command: string, values: readonly number[]): void => {
    d += command + values.map((v) => round(v, digits)).join(" ").replaceAll(" -", "-");
  };
  for (const { closed, points } of outline) {
    if (points.length < 2) continue;
    write("M", points.slice(0, 2));
    for (let i = 2; i < points.length; i += 6) {
      const [x0, y0, x1, y1, x2, y2, x, y] = points.slice(i - 2, i + 6) as [number, number, number, number, number, number, number, number];
      const off = Math.max(
        Math.abs(x1 - x0 - (x - x0) / 3), Math.abs(y1 - y0 - (y - y0) / 3),
        Math.abs(x2 - x0 - ((x - x0) * 2) / 3), Math.abs(y2 - y0 - ((y - y0) * 2) / 3),
      );
      if (off > 0.5 * 10 ** -digits) write("C", [x1, y1, x2, y2, x, y]);
      // The way back along a straight line is what closing does.
      else if (!(closed && i + 6 >= points.length)) write("L", [x, y]);
    }
    if (closed) d += "Z";
  }
  return d;
}
