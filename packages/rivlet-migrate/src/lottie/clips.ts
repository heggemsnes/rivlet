/** Clips that move. A `clipPath` cannot be animated, but the group that it is on can. */
import { group, type Link } from "../draft.js";
import { contour, type Contour, type Layout, outlineFrom, pathData, winding } from "../geometry.js";
import { type Channel, type Key, varies } from "../keyframes.js";
import type { ClipPath, FillRule } from "../types.js";
import type { Scene } from "./scene.js";
import { away } from "./transform.js";

export type Area = {
  points: Channel;
  layout: Layout;
  rule: FillRule;
  /** Everything but the outline. */
  outside: boolean;
};

const FAR = 1e5;
const everything: Contour = contour([{ at: [-FAR, -FAR] }, { at: [FAR, -FAR] }, { at: [FAR, FAR] }, { at: [-FAR, FAR] }], true);

function clipPath({ layout, rule, outside }: Area, points: readonly number[]): ClipPath {
  const outline = outlineFrom(layout, points).map((c) => ({ ...c, closed: true }));
  if (outside) return { type: "path", d: pathData([everything, ...outline]), fillRule: "evenodd" };
  return rule === "evenodd" ? { type: "path", d: pathData(outline), fillRule: rule } : pathData(outline);
}

/** The groups that clip what is in them to `area`, which is in the coordinates they are put in. */
export function clipLinks(scene: Scene, area: Area, key: unknown, code: string, path: string): Link[] {
  if (!varies(area.points)) return [{ key, make: () => group({ clipPath: clipPath(area, area.points[0]!.value) }) }];
  const size = (k: Key): number => outlineFrom(area.layout, k.value).reduce((sum, c) => sum + Math.abs(winding(c)), 0);
  // An outline that only grows or moves is one of its keyframes in a group that does so instead.
  const base = area.points.reduce((best, k) => (size(k) > size(best) ? k : best)).value;
  const moved = asMovement(area.points, base, scene.tolerance);
  if (moved && !(area.outside && moved.some((k) => Math.abs(k.value[2]!) < 0.05 || Math.abs(k.value[3]!) < 0.05))) {
    const only = (place: number, change = (v: number): number => v): Channel => moved.map((k) => ({ ...k, value: [change(k.value[place]!)] }));
    const back = (place: number): Channel => scene.fuse([moved], (v) => [-v[place]! / away(v[place + 2]!)], { tolerance: scene.tolerance / 2 });
    const over = (place: number): Channel => scene.fuse([moved], (v) => [1 / away(v[place]!)], { tolerance: 5e-4 });
    const there = scene.part({ x: only(0), y: only(1), scaleX: only(2, away), scaleY: only(3, away) });
    const inverse = scene.part({ x: back(0), y: back(1), scaleX: over(2), scaleY: over(3) });
    return [
      { key, make: () => group({ ...there, clipPath: clipPath(area, base) }) },
      { key: `${path} back`, make: () => group(inverse) },
    ];
  }
  if (area.outside) {
    // One that stays about where it is can stand still. Of one that goes places, any would be wrong.
    const stays = area.points.every((k) => overlap(k.value, base) > 0.5);
    scene.report.warn(code, `The outline that is cut out of this changes its form over time, which a clip cannot do. ${stays ? "It is as at its smallest." : "Nothing is cut out."}`, path);
    const smallest = area.points.reduce((best, k) => (size(k) < size(best) ? k : best)).value;
    return stays ? [{ key, make: () => group({ clipPath: clipPath(area, smallest) }) }] : [];
  }
  scene.report.warn(code, "The outline that clips this changes its form over time, which a clip cannot do. It is as at its largest.", path);
  return [{ key, make: () => group({ clipPath: clipPath(area, base) }) }];
}

/** How much of the boxes around two outlines they share, from 0 to 1. */
function overlap(a: readonly number[], b: readonly number[]): number {
  let [both, all] = [1, 1];
  for (const side of [0, 1]) {
    const [p, q] = [a, b].map((points) => points.filter((_, i) => i % 2 === side)) as [number[], number[]];
    both *= Math.max(0, Math.min(Math.max(...p), Math.max(...q)) - Math.max(Math.min(...p), Math.min(...q)));
    all *= Math.max(...p, ...q) - Math.min(...p, ...q);
  }
  return all > 0 ? both / all : 0;
}

/** x, y, scaleX and scaleY that take `base` to each of the keys, if there are such. */
function asMovement(points: Channel, base: readonly number[], tolerance: number): Channel | undefined {
  const axis = (value: readonly number[], first: number): [number, number] | undefined => {
    const pairs = base.flatMap((b, i) => (i % 2 === first ? [[b, value[i]!] as const] : []));
    const [meanFrom, meanTo] = [0, 1].map((side) => pairs.reduce((sum, p) => sum + p[side]!, 0) / pairs.length) as [number, number];
    const spread = pairs.reduce((sum, [b]) => sum + (b - meanFrom) ** 2, 0);
    const scale = spread < 1e-9 ? 1 : pairs.reduce((sum, [b, v]) => sum + (b - meanFrom) * (v - meanTo), 0) / spread;
    const shift = meanTo - scale * meanFrom;
    return pairs.every(([b, v]) => Math.abs(b * scale + shift - v) <= tolerance) ? [shift, scale] : undefined;
  };
  const out: Key[] = [];
  for (const key of points) {
    const [x, y] = [axis(key.value, 0), axis(key.value, 1)];
    if (!x || !y) return undefined;
    out.push({ ...key, value: [x[0], y[0], x[1], y[1]] });
  }
  return out;
}
