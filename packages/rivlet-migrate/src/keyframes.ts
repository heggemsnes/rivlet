/**
 * Keyframes for lists of numbers: a coordinate is a list of one, a colour a list of four, and an
 * outline a list of all its points. Both migrators bring everything that moves to this form, so that
 * cutting, reversing and combining is written once.
 */
import type { Ease } from "./types.js";

export type Key = { t: number; value: readonly number[]; ease: Ease };
/** In order of `t`, in milliseconds, and never empty. `ease` is about the way to the next key. */
export type Channel = readonly Key[];

const HAIR = 0.01;

export const constant = (value: readonly number[]): Channel => [{ t: 0, value, ease: "linear" }];

const mix = (a: readonly number[], b: readonly number[], u: number): number[] => a.map((v, i) => v + ((b[i] ?? v) - v) * u);
const farthest = (a: readonly number[], b: readonly number[]): number => a.reduce((most, v, i) => Math.max(most, Math.abs(v - (b[i] ?? v))), 0);
const same = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

export const varies = (channel: Channel): boolean => channel.some((key) => !same(key.value, channel[0]!.value));

const cubic = (p1: number, p2: number, s: number): number => 3 * (1 - s) ** 2 * s * p1 + 3 * (1 - s) * s * s * p2 + s ** 3;

/** The curve parameter where x is `u`. x only grows, so halving always gets there. */
function parameterAt(x1: number, x2: number, u: number): number {
  let [low, high] = [0, 1];
  for (let i = 0; i < 40; i++) {
    const middle = (low + high) / 2;
    if (cubic(x1, x2, middle) < u) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/** How far the value has come when part `u` of the time has passed. */
export function progress(ease: Ease, u: number): number {
  if (u >= 1) return 1;
  if (u <= 0 || ease === "hold") return 0;
  if (ease === "linear") return u;
  const [x1, y1, x2, y2] = ease.cubicBezier;
  return cubic(y1, y2, parameterAt(x1, x2, u));
}

/** Where `t` is: the key before it, and how far on the way to the next. */
function locate(channel: Channel, t: number): { index: number; part: number } {
  let index = channel.length - 1;
  while (index > 0 && channel[index]!.t > t) index--;
  const [from, to] = [channel[index]!, channel[index + 1]];
  return { index, part: to && t > from.t ? (t - from.t) / (to.t - from.t) : 0 };
}

export function sample(channel: Channel, t: number): readonly number[] {
  const { index, part } = locate(channel, t);
  const from = channel[index]!;
  const to = channel[index + 1];
  const eased = progress(from.ease, part);
  return to && eased !== 0 ? mix(from.value, to.value, eased) : from.value;
}

/** What is left of `ease` after part `u`, as an ease of its own. The rest of a cubic is a cubic. */
function restOf(ease: Ease, u: number): Ease {
  if (typeof ease === "string" || u <= 0) return ease;
  const [x1, y1, x2, y2] = ease.cubicBezier;
  const s = parameterAt(x1, x2, u);
  const rest = (p1: number, p2: number): [number, number, number] => {
    const [a, b, c] = [p1 * s, p1 + (p2 - p1) * s, p2 + (1 - p2) * s];
    const [ab, bc] = [a + (b - a) * s, b + (c - b) * s];
    return [ab + (bc - ab) * s, bc, c];
  };
  const [x0, xa, xb] = rest(x1, x2);
  const [y0, ya, yb] = rest(y1, y2);
  if (1 - x0 < 1e-6 || Math.abs(1 - y0) < 1e-6) return "linear";
  return bezier((xa - x0) / (1 - x0), (ya - y0) / (1 - y0), (xb - x0) / (1 - x0), (yb - y0) / (1 - y0));
}

/** An ease that the format takes: x within 0 to 1, and a straight line called by its name. */
export function bezier(x1: number, y1: number, x2: number, y2: number): Ease {
  if (![x1, y1, x2, y2].every(Number.isFinite)) return "linear";
  const unit = (v: number): number => Math.min(1, Math.max(0, v));
  const [a, b, c, d] = [unit(x1), clampY(y1), unit(x2), clampY(y2)];
  return Math.abs(a - b) < 1e-4 && Math.abs(c - d) < 1e-4 ? "linear" : { cubicBezier: [a, b, c, d] };
}
const clampY = (v: number): number => Math.min(1000, Math.max(-1000, v));

/** The part between `from` and `to`, with `from` as the new zero. */
export function cut(channel: Channel, from: number, to: number): Channel {
  const { index, part } = locate(channel, from);
  const first = channel[index]!;
  // Before the first key its value holds, and that key is still to come.
  const early = first.t > from;
  const out: Key[] = [{ t: 0, value: sample(channel, from), ease: early || !channel[index + 1] ? "linear" : restOf(first.ease, part) }];
  for (const key of channel.slice(early ? index : index + 1)) {
    if (key.t > from) out.push({ ...key, t: key.t - from });
    if (key.t >= to) break;
  }
  return out;
}

export const retime = (channel: Channel, change: (t: number) => number): Channel => channel.map((key) => ({ ...key, t: change(key.t) }));

/** The same movement played backwards over `duration`. */
export function reverse(channel: Channel, duration: number): Channel {
  if (channel.length === 1) return channel;
  const out: Key[] = [];
  for (let i = channel.length - 1; i >= 0; i--) {
    const key = channel[i]!;
    const before = channel[i - 1];
    // Going back, a hold shows the earlier value from the moment it is entered.
    const held = before?.ease === "hold";
    const ease = !before || held ? (before ? "hold" : "linear") : mirrored(before.ease);
    out.push({ t: duration - key.t, value: held ? before.value : key.value, ease });
  }
  return out.some((key) => key.t < 0) ? cut(out, 0, duration) : out;
}

function mirrored(ease: Ease): Ease {
  if (typeof ease === "string") return ease;
  const [x1, y1, x2, y2] = ease.cubicBezier;
  return bezier(1 - x2, 1 - y2, 1 - x1, 1 - y1);
}

const easeKey = (ease: Ease): string => (typeof ease === "string" ? ease : ease.cubicBezier.map((v) => v.toFixed(4)).join());

/** Whether the channels have their keys at the same times and move between them in the same way. */
function inStep(channels: readonly Channel[]): boolean {
  const [first, ...rest] = channels;
  return rest.every(
    (other) =>
      other.length === first!.length &&
      other.every((key, i) => {
        const mate = first![i]!;
        return Math.abs(key.t - mate.t) < HAIR && (i === other.length - 1 || easeKey(key.ease) === easeKey(mate.ease));
      }),
  );
}

export type FuseOptions = {
  /** How far off a value may be. */
  tolerance: number;
  /** Milliseconds between samples when nothing simpler is close enough. */
  step?: number;
  /** Places in the result that hold degrees, which should not jump by whole turns. */
  angles?: readonly number[];
};

const MAX_SAMPLES = 2400;

/**
 * One channel for `compute`, a function of the values of other channels. The keys of the sources are
 * kept when that gives the right movement in between too. If not, it is sampled, and as many samples
 * dropped as `tolerance` allows.
 */
export function fuse(channels: readonly Channel[], compute: (values: readonly (readonly number[])[]) => readonly number[], options: FuseOptions): Channel {
  const moving = channels.filter(varies);
  const at = (t: number): readonly number[] => compute(channels.map((channel) => sample(channel, t)));
  if (moving.length === 0) return constant(at(0));

  const straighten = (keys: Key[]): Key[] => {
    for (const place of options.angles ?? []) {
      for (let i = 1; i < keys.length; i++) {
        const [before, value] = [keys[i - 1]!.value[place]!, [...keys[i]!.value]];
        value[place] = value[place]! + 360 * Math.round((before - value[place]!) / 360);
        keys[i] = { ...keys[i]!, value };
      }
    }
    return keys;
  };

  if (inStep(moving)) {
    const keys = straighten(moving[0]!.map((key) => ({ ...key, value: at(key.t) })));
    const fits = keys.every((key, i) => {
      const next = keys[i + 1];
      if (!next || key.ease === "hold") return true;
      return [0.13, 0.31, 0.5, 0.69, 0.87].every((part) => {
        const t = key.t + (next.t - key.t) * part;
        const [wanted, got] = [at(t), sample(keys, t)];
        return wanted.every((v, i) => {
          const miss = Math.abs(v - got[i]!);
          return (options.angles?.includes(i) ? Math.min(miss % 360, 360 - (miss % 360)) : miss) <= options.tolerance;
        });
      });
    });
    if (fits) return keys;
  }

  const times = new Set<number>();
  for (const channel of moving) {
    channel.forEach((key, i) => {
      // A jump is two samples close to each other.
      if (channel[i - 1]?.ease === "hold") times.add(key.t - HAIR);
      times.add(key.t);
    });
  }
  const known = [...times].sort((a, b) => a - b);
  const [begin, end] = [known[0]!, known.at(-1)!];
  const step = Math.max(options.step ?? 1000 / 60, (end - begin) / MAX_SAMPLES);
  for (let t = begin + step; t < end; t += step) times.add(t);
  const all = [...times].sort((a, b) => a - b).filter((t, i, list) => i === 0 || t - list[i - 1]! >= HAIR / 2);
  return thin(straighten(all.map((t): Key => ({ t, value: at(t), ease: "linear" }))), options.tolerance);
}

/** Leaves out the keys of a linear channel that the others give anyway (Ramer–Douglas–Peucker). */
function thin(keys: readonly Key[], tolerance: number): Channel {
  const keep = new Set([0, keys.length - 1]);
  const spans: [number, number][] = [[0, keys.length - 1]];
  for (let span = spans.pop(); span; span = spans.pop()) {
    const [from, to] = [keys[span[0]]!, keys[span[1]]!];
    let [worst, off] = [-1, tolerance];
    for (let i = span[0] + 1; i < span[1]; i++) {
      const key = keys[i]!;
      const miss = farthest(key.value, mix(from.value, to.value, (key.t - from.t) / (to.t - from.t)));
      if (miss > off) [worst, off] = [i, miss];
    }
    if (worst < 0) continue;
    keep.add(worst);
    spans.push([span[0], worst], [worst, span[1]]);
  }
  return keys.filter((_, i) => keep.has(i));
}

/** A way between two keys that no ease describes, as short straight lines. Leaves out the last key. */
export function bake(from: Key, to: Key, at: (part: number) => readonly number[], tolerance: number, step = 1000 / 60): Key[] {
  const count = Math.min(MAX_SAMPLES, Math.max(1, Math.ceil((to.t - from.t) / step)));
  const keys = Array.from({ length: count + 1 }, (_, i): Key => {
    const part = i / count;
    const value = i === 0 ? from.value : i === count ? to.value : at(part);
    return { t: from.t + (to.t - from.t) * part, value, ease: "linear" };
  });
  return thin(keys, tolerance).slice(0, -1);
}

/** Writes an ease that the format does not have. */
export function flatten(from: Key, to: Key, curve: (part: number) => number, tolerance: number): Key[] {
  return bake(from, to, (part) => mix(from.value, to.value, curve(part)), tolerance);
}

/** `channel` as seen through a clock: `clock` says which time (its one value) it is at each moment. */
export function through(channel: Channel, clock: Channel, options: FuseOptions): Channel {
  if (channel.length === 1) return channel;
  const [from, to] = [clock[0]!, clock[1]];
  const begin = from.value[0]!;
  if (!varies(clock)) return constant(sample(channel, begin));
  if (clock.length === 2 && to && from.ease === "linear" && to.value[0]! > begin) {
    // A steady clock only moves and stretches the keys.
    const length = to.value[0]! - begin;
    const keys = cut(channel, begin, begin + length);
    const inside = keys.filter((key) => key.t <= length);
    const last = inside.at(-1)!;
    const more = inside.length < keys.length && last.t < length;
    if (!more || typeof last.ease === "string") {
      const all = more ? [...inside, { t: length, value: sample(keys, length), ease: "linear" as const }] : inside;
      return retime(all, (t) => from.t + (t * (to.t - from.t)) / length);
    }
  }
  return fuse([clock], ([time]) => sample(channel, time![0]!), options);
}
