/** Reads Lottie properties as channels. Their times are still frames; `Clock` turns them into milliseconds. */
import { bake, bezier, type Channel, constant, type FuseOptions, type Key, progress, retime, sample, through } from "../keyframes.js";
import { type Contour, contour, type Layout, layoutOf, type Vertex } from "../geometry.js";
import type { Report } from "../report.js";
import type { Ease } from "../types.js";
import type { Bezier, Lottie, LottieKey, Prop, SplitPosition, Tangent, Vector } from "./format.js";

/** Turns the frames of a composition into the milliseconds of the timeline it ends up in. */
export type Clock = {
  /** The frames that can be seen. */
  window: readonly [number, number];
  toMs(channel: Channel, options: FuseOptions): Channel;
};

export const steadyClock = (window: readonly [number, number], begin: number, msPerFrame: number): Clock => ({
  window,
  toMs: (channel) => retime(channel, (t) => (t - begin) * msPerFrame),
});

/** A composition inside another, starting at `start` and stretched by `stretch`. */
export const insideClock = (outer: Clock, window: readonly [number, number], start: number, stretch: number): Clock => ({
  window,
  toMs: (channel, options) => outer.toMs(retime(channel, (t) => t * stretch + start), options),
});

/** A composition whose frame is itself a property. `frames` is already in milliseconds. */
export function remappedClock(frames: Channel): Clock {
  const seen = frames.map((key) => key.value[0]!);
  return {
    window: [Math.min(...seen), Math.max(...seen) + 1e-3],
    toMs: (channel, options) => through(channel, frames, options),
  };
}

const isKeyed = <T>(k: unknown): k is LottieKey<T>[] => Array.isArray(k) && typeof k[0] === "object" && k[0] !== null && "t" in k[0];
const list = (v: Vector | undefined): readonly number[] => (typeof v === "number" ? [v] : Array.isArray(v) ? v : []);
/** The engine takes numbers up to 1e9; damaged files have larger ones. */
const finite = (v: unknown, fallback: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.min(1e8, Math.max(-1e8, v)) : fallback);

function easeOf(key: LottieKey<unknown>, place: number): Ease {
  if (key.h === 1) return "hold";
  const { o, i } = key;
  if (!o || !i) return "linear";
  const at = (t: Tangent, axis: "x" | "y"): number => {
    const values = list(t[axis]);
    return values[place] ?? values[0] ?? NaN;
  };
  return bezier(at(o, "x"), at(o, "y"), at(i, "x"), at(i, "y"));
}

/** The keys that have a value, in order. In older files the last one has none, and the one before says where it ends. */
function keysOf<T>(keys: readonly LottieKey<T>[]): { key: LottieKey<T>; value: T }[] {
  const out: { key: LottieKey<T>; value: T }[] = [];
  keys.forEach((key, i) => {
    const value = key.s ?? keys[i - 1]?.e;
    if (value === undefined || !Number.isFinite(key.t)) return;
    if (out.length > 0 && key.t <= out.at(-1)!.key.t) out.pop();
    out.push({ key, value });
  });
  return out;
}

export class Reader {
  constructor(
    private readonly lottie: Lottie,
    readonly report: Report,
    /** How far off a coordinate may be. */
    readonly tolerance: number,
  ) {}

  private resolve<T>(prop: Prop<T> | undefined, path: string): Prop<T> | undefined {
    if (typeof prop === "number" || Array.isArray(prop)) return { k: prop as T };
    if (typeof prop !== "object" || prop === null) return undefined;
    if (typeof prop.x === "string") this.report.warn("lottie-expression", "Expressions do not run; the keyframes, or the value it had when it was exported, are used.", path);
    // A slot goes before the value that is written next to it.
    const slot = prop.sid === undefined ? undefined : this.lottie.slots?.[prop.sid]?.p;
    return (slot as Prop<T> | undefined) ?? prop;
  }

  /** One channel for each of the `fallback` numbers, since each can have an ease of its own. */
  numbers(prop: Prop | undefined, fallback: readonly number[], path: string): Channel[] {
    const source = this.resolve(prop, path)?.k;
    if (!isKeyed<Vector>(source)) {
      const values = list(source as Vector | undefined);
      return fallback.map((v, i) => constant([finite(values[i], v)]));
    }
    const keys = keysOf(source);
    if (keys.length === 0) return fallback.map((v) => constant([v]));
    return fallback.map((v, place) => keys.map(({ key, value }, i): Key => ({ t: key.t, value: [finite(list(value)[place], v)], ease: i < keys.length - 1 ? easeOf(key, place) : "linear" })));
  }

  number(prop: Prop | undefined, fallback: number, path: string): Channel {
    return this.numbers(prop, [fallback], path)[0]!;
  }

  /** x and y, which may be two properties, or one that goes along a curve. */
  position(prop: Prop | SplitPosition | undefined, path: string): [Channel, Channel] {
    if (typeof prop === "object" && prop !== null && "s" in prop && prop.s === true) return [this.number(prop.x, 0, `${path}.x`), this.number(prop.y, 0, `${path}.y`)];
    const own = prop as Prop | undefined;
    const [x, y] = this.numbers(own, [0, 0], path) as [Channel, Channel];
    const source = this.resolve(own, path)?.k;
    if (!isKeyed<Vector>(source) || !source.some((key) => bends(key))) return [x, y];
    const keys = keysOf(source);
    const step = this.lottie.fr / 60;
    const both = keys.flatMap(({ key, value }, i): Key[] => {
      const next = keys[i + 1];
      const from: Key = { t: key.t, value: pair(value), ease: "linear" };
      if (!next) return [from];
      const to: Key = { t: next.key.t, value: pair(next.value), ease: "linear" };
      const ease = easeOf(key, 0);
      if (ease === "hold" || isStraight(from.value, list(key.to), list(key.ti), to.value)) return [{ ...from, ease }];
      const along = curve(from.value, list(key.to), list(key.ti), to.value);
      return bake(from, to, (part) => along(progress(ease, part)), this.tolerance / 2, step);
    });
    const only = (place: number): Channel => both.map((key) => ({ ...key, value: [key.value[place]!] }));
    return [only(0), only(1)];
  }

  /** A path. Its points move together, with one ease. */
  outline(prop: Prop<Bezier> | undefined, path: string): { channel: Channel; layout: Layout } | undefined {
    const source = this.resolve(prop, path)?.k;
    // The value of a keyframe is a list with one path in it.
    const keys: { t: number; ease: Ease; shape: Bezier }[] = isKeyed<Bezier | Bezier[]>(source)
      ? keysOf(source).flatMap(({ key, value }) => {
          const shape = Array.isArray(value) ? value[0] : value;
          return isBezier(shape) ? [{ t: key.t, ease: easeOf(key, 0), shape }] : [];
        })
      : isBezier(source) ? [{ t: 0, ease: "linear", shape: source }] : [];
    if (keys.length === 0) return undefined;
    const count = Math.max(...keys.map((k) => k.shape.v.length));
    if (count === 0) return undefined;
    const shapes = keys.map((k) => vertices(k.shape, count));
    const closed = keys[0]!.shape.c === true;
    // A piece is only a line when it is one in every keyframe. Otherwise its control points start out in the corners.
    const straight = Array.from({ length: count }, (_, i) => shapes.every((s) => isZero(s[i]!.out) && isZero(s[(i + 1) % count]!.in)));
    const contours = shapes.map((shape): Contour => {
      const points = shape.map((v, i): Vertex => ({
        at: v.at,
        out: straight[i] ? undefined : [v.at[0] + v.out[0], v.at[1] + v.out[1]],
        in: straight[(i + count - 1) % count] ? undefined : [v.at[0] + v.in[0], v.at[1] + v.in[1]],
      }));
      return contour(points, closed);
    });
    const channel = keys.map((key, i): Key => ({ t: key.t, value: contours[i]!.points, ease: i < keys.length - 1 ? key.ease : "linear" }));
    return { channel, layout: layoutOf([contours[0]!]) };
  }
}

const isBezier = (v: unknown): v is Bezier => typeof v === "object" && v !== null && ["v", "i", "o"].every((key) => Array.isArray((v as Record<string, unknown>)[key]));
const isZero = ([x, y]: readonly [number, number]): boolean => Math.abs(x) < 1e-6 && Math.abs(y) < 1e-6;
const pair = (v: Vector | undefined): [number, number] => [finite(list(v)[0], 0), finite(list(v)[1], 0)];

type Corner = { at: [number, number]; in: [number, number]; out: [number, number] };
/** The corners of a path. One with too few gets its last again, which does not show. */
function vertices({ v, i, o }: Bezier, count: number): Corner[] {
  return Array.from({ length: count }, (_, n) => {
    const place = Math.min(n, v.length - 1);
    const extra = n > place;
    return { at: pair(v[place]), in: extra ? [0, 0] : pair(i[place]), out: extra || (n < count - 1 && place === v.length - 1) ? [0, 0] : pair(o[place]) };
  });
}

function bends(key: LottieKey<Vector>): boolean {
  return [...(key.to ?? []), ...(key.ti ?? [])].some((v) => Math.abs(v) > 1e-3);
}

/** Whether both tangents are along the line from `a` to `b`. The players then go straight from one to the other. */
function isStraight(a: readonly number[], to: readonly number[], ti: readonly number[], b: readonly number[]): boolean {
  const [dx, dy] = [b[0]! - a[0]!, b[1]! - a[1]!];
  return (dx !== 0 || dy !== 0) && [to, ti].every(([x = 0, y = 0]) => Math.abs(dx * y - dy * x) < 1e-3);
}

/** A point on the way from `a` to `b` by how much of its length is covered, which is how Lottie moves along curves. */
function curve(a: readonly number[], to: readonly number[], ti: readonly number[], b: readonly number[]): (part: number) => number[] {
  const at = (s: number): number[] =>
    [0, 1].map((i) => {
      const [p0, p3] = [a[i]!, b[i]!];
      const [p1, p2] = [p0 + (to[i] ?? 0), p3 + (ti[i] ?? 0)];
      return (1 - s) ** 3 * p0 + 3 * (1 - s) ** 2 * s * p1 + 3 * (1 - s) * s * s * p2 + s ** 3 * p3;
    });
  const table: Key[] = [];
  let [length, before] = [0, at(0)];
  for (let i = 0; i <= 150; i++) {
    const point = at(i / 150);
    length += Math.hypot(point[0]! - before[0]!, point[1]! - before[1]!);
    if (table.length === 0 || length > table.at(-1)!.t) table.push({ t: length, value: point, ease: "linear" });
    before = point;
  }
  return (part) => {
    const [first, second, late, last] = [table[0]!, table[1], table.at(-2), table.at(-1)!];
    // An ease that goes past the ends goes on straight ahead.
    if (part < 0 && second) return [0, 1].map((i) => first.value[i]! + ((second.value[i]! - first.value[i]!) / second.t) * part * length);
    if (part > 1 && late) return [0, 1].map((i) => last.value[i]! + ((last.value[i]! - late.value[i]!) / (last.t - late.t)) * (part - 1) * length);
    return [...sample(table, part * length)];
  };
}
