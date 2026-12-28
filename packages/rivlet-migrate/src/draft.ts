/**
 * A drawing while it is being put together. Nodes have no ids yet, tracks sit on the nodes they move,
 * and there may be more groups than needed. `finish` tidies up and writes the nodes and timelines.
 */
import { type Channel, constant, cut, type Key, reverse, retime, sample, varies } from "./keyframes.js";
import { round } from "./geometry.js";
import type { ClipPath, Ease, FillRule, Gradient, Keyframe, Loop, Node, Property, Shape, Stroke, Timeline, Track, Transform } from "./types.js";

/** `channel` holds one number, four for a colour, or all points of an outline. */
export type DraftTrack = {
  /** Which of the source's animations it is from. */
  clip: number;
  property: Property;
  channel: Channel;
  /** For values that are written as text. */
  write?: ((value: readonly number[]) => string) | undefined;
};

export type Draft = {
  shape: Shape;
  name?: string | undefined;
  /** Keeps its name when it is folded together with what is in it. */
  titled?: boolean;
  /** What it was in the source, for listeners and the like. */
  sources: unknown[];
  transform: Transform;
  opacity: number;
  hidden?: boolean;
  fill?: string | Gradient | undefined;
  fillRule?: FillRule | undefined;
  stroke?: Stroke | undefined;
  clipPath?: ClipPath | undefined;
  tracks: DraftTrack[];
  children: Draft[];
  /** Paints with the same geometry can share a node. */
  geometry?: unknown;
};

export const draft = (shape: Shape, more: Partial<Draft> = {}): Draft => ({
  shape, sources: [], transform: {}, opacity: 1, tracks: [], children: [], ...more,
});
export const group = (more: Partial<Draft> = {}): Draft => draft({ type: "group" }, more);

/** A group that content sits in. Neighbours whose links have the same key share the group. */
export type Link = { key: unknown; make: () => Draft };

/** Puts each content, bottom first, inside its chain of groups, without changing the order. */
export function nest(items: readonly { chain: readonly Link[]; content: readonly Draft[] }[]): Draft[] {
  const root = group();
  const open: { key: unknown; draft: Draft }[] = [];
  for (const { chain, content } of items) {
    let shared = 0;
    while (shared < open.length && shared < chain.length && open[shared]!.key === chain[shared]!.key) shared++;
    open.length = shared;
    for (const link of chain.slice(shared)) {
      const made = link.make();
      (open.at(-1)?.draft ?? root).children.push(made);
      open.push({ key: link.key, draft: made });
    }
    (open.at(-1)?.draft ?? root).children.push(...content);
  }
  return root.children;
}

/** Puts a stroke on the same node as the fill right below it when they have the same outline. */
export function mergePaints(paints: readonly Draft[]): Draft[] {
  const plain = (d: Draft): boolean => d.opacity === 1 && !d.tracks.some((t) => t.property === "opacity");
  const out: Draft[] = [];
  for (const paint of paints) {
    const below = out.at(-1);
    if (below && below.geometry !== undefined && below.geometry === paint.geometry && below.fill && !below.stroke && paint.stroke && !paint.fill && plain(below) && plain(paint)) {
      out[out.length - 1] = {
        ...below,
        // The shape of the stroke, which may have to start where a trim starts.
        shape: paint.shape,
        stroke: paint.stroke,
        tracks: [...below.tracks.filter((t) => t.property !== "d"), ...paint.tracks],
      };
    } else out.push(paint);
  }
  return out;
}

const MOVES: ReadonlySet<Property> = new Set(["x", "y", "rotation", "scaleX", "scaleY"]);
const stillTransform = (d: Draft): boolean =>
  !d.tracks.some((t) => MOVES.has(t.property)) &&
  Object.entries(d.transform).every(([key, v]) => (key.startsWith("scale") ? v === 1 : key.startsWith("pivot") || v === 0));
const stillOpacity = (d: Draft): boolean => d.opacity === 1 && !d.tracks.some((t) => t.property === "opacity");

/** Drops empty groups, and folds a group with one child into it where that changes nothing. */
function tidy(drafts: readonly Draft[]): Draft[] {
  return drafts.flatMap((d): Draft[] => {
    if (d.shape.type !== "group") return [d];
    const children = tidy(d.children);
    const only = children[0];
    if (!only) return [];
    const outer = { ...d, children };
    if (children.length > 1 || (d.clipPath && only.clipPath)) return [outer];
    const [movesOut, movesIn] = [!stillTransform(d), !stillTransform(only)];
    const [fadesOut, fadesIn] = [!stillOpacity(d), !stillOpacity(only)];
    // A clip is in the coordinates of its own node, so it cannot take on the transform of another.
    if ((movesOut && movesIn) || (fadesOut && fadesIn) || (d.clipPath && movesIn)) return [outer];
    return [
      {
        ...only,
        name: d.titled ? d.name : (only.name ?? d.name),
        titled: d.titled || only.titled || false,
        sources: [...d.sources, ...only.sources],
        transform: movesOut ? d.transform : only.transform,
        opacity: fadesOut ? d.opacity : only.opacity,
        hidden: d.hidden || only.hidden || false,
        clipPath: only.clipPath ?? d.clipPath,
        tracks: [...d.tracks, ...only.tracks],
      },
    ];
  });
}

export class Names {
  private readonly taken = new Set<string>();
  /** An id for `name` that nothing else has. */
  id(name: string | undefined, fallback: string): string {
    const slug = (name ?? "").normalize("NFC").trim().toLowerCase().replace(/[^\p{L}\p{N}_]+/gu, "-").replace(/^-+|-+$/g, "") || fallback;
    let id = slug;
    for (let n = 2; this.taken.has(id); n++) id = `${slug}-${n}`;
    this.taken.add(id);
    return id;
  }
}

/** A stretch of one of the source's animations that becomes a timeline. */
export type Cutout = {
  clip: number;
  name: string;
  /** In the time of the source's channels, in milliseconds. */
  from: number;
  to: number;
  /** How many times as fast it plays. Below zero is backwards. */
  speed?: number;
  loop: Loop;
  /** Stands still at `from`. */
  still?: boolean;
};

export type Finished = {
  nodes: Node[];
  timelines: Timeline[];
  /** Ids of the nodes that something in the source became. */
  idsOf: (source: unknown) => string[];
};

export type FinishOptions = {
  /** Lets the drawing at rest be as at the start of the first cutout, for sources with only one. */
  restAtStart: boolean;
  names?: Names;
};

export function finish(drafts: readonly Draft[], cutouts: readonly Cutout[], options: FinishOptions): Finished {
  const names = options.names ?? new Names();
  const timelineNames = new Names();
  const sources = new Map<unknown, string[]>();
  const timelines = cutouts.map(({ name, from, to, speed = 1, loop }): Timeline => {
    const id = timelineNames.id(name, "timeline");
    return { id, ...(name && name !== id && { name }), durationMs: Math.max(1, round((to - from) / Math.abs(speed || 1))), loop, tracks: [] };
  });

  const write = (d: Draft): Node => {
    const id = names.id(d.name, d.shape.type);
    for (const source of d.sources) sources.set(source, [...(sources.get(source) ?? []), id]);
    const first = cutouts[0];
    let rest = d;
    if (options.restAtStart && first) {
      for (const track of d.tracks) if (track.clip === first.clip) rest = withValue(rest, track, valueText(track, sample(track.channel, (first.speed ?? 1) < 0 ? first.to : first.from)));
    }
    const node = writeNode(rest, id);
    cutouts.forEach((cutout, i) => {
      for (const track of d.tracks) {
        if (track.clip !== cutout.clip) continue;
        const channel = takeOut(track.channel, cutout);
        const keyframes = writeKeys(channel, track, timelines[i]!.durationMs);
        // What never changes and is as drawn needs no track.
        if (keyframes.length === 1 && keyframes[0]!.value === valueOf(node, track.property)) continue;
        timelines[i]!.tracks.push({ nodeId: id, property: track.property, keyframes } satisfies Track);
      }
    });
    if (d.shape.type === "group") node.children = d.children.map(write);
    return node;
  };
  const nodes = tidy(drafts).map(write);
  return { nodes, timelines, idsOf: (source) => sources.get(source) ?? [] };
}

function takeOut(channel: Channel, { from, to, speed = 1, still }: Cutout): Channel {
  if (still || speed === 0) return constant(sample(channel, from));
  const part = cut(channel, from, to);
  const way = speed < 0 ? reverse(cutEnd(part, to - from), to - from) : part;
  return Math.abs(speed) === 1 ? way : retime(way, (t) => t / Math.abs(speed));
}

/** Without a key past the end, so that a channel can be turned around. */
function cutEnd(channel: Channel, end: number): Channel {
  const last = channel.at(-1)!;
  if (last.t <= end) return channel;
  return [...channel.slice(0, -1), { ...last, t: Math.max(end, channel.at(-2)!.t + 0.01), value: sample(channel, end) }];
}

const valueText = (track: Pick<DraftTrack, "write">, value: readonly number[]): number | string => track.write?.(value) ?? round(value[0]!, 4);

function writeKeys(channel: Channel, track: DraftTrack, duration: number): Keyframe[] {
  if (!varies(channel)) return [{ t: 0, value: valueText(track, channel[0]!.value) }];
  const out: Keyframe[] = [];
  channel.forEach((key: Key, i) => {
    const t = Math.max(0, round(key.t, 2));
    const value = valueText(track, key.value);
    const before = out.at(-1);
    if (before && t <= before.t) {
      // Too close to tell apart: the later one is what lasts.
      out[out.length - 1] = { t: before.t, value, ...easeField(key.ease) };
      return;
    }
    // Three in a row with one value: the middle one says nothing.
    if (before && out.length > 1 && before.value === value && out.at(-2)!.value === value) out.pop();
    const last = i === channel.length - 1 || t >= duration;
    out.push({ t, value, ...(last ? {} : easeField(key.ease)) });
  });
  // An ease between two equal values says nothing either.
  for (const [i, key] of out.entries()) if (key.ease && (out[i + 1]?.value ?? key.value) === key.value) delete key.ease;
  const [only, next] = out;
  if (out.length === 2 && only!.value === next!.value) out.pop();
  return out;
}

function easeField(ease: Ease): { ease?: Ease } {
  if (ease === "linear") return {};
  return { ease: ease === "hold" ? ease : { cubicBezier: ease.cubicBezier.map((v) => round(v, 4)) as [number, number, number, number] } };
}

function valueOf(node: Node, property: Property): number | string | undefined {
  switch (property) {
    case "d":
      return node.type === "path" ? node.d : undefined;
    case "fillColor":
      return typeof node.fill === "string" ? node.fill : undefined;
    case "strokeColor":
      return node.stroke?.color;
    case "strokeWidth":
      return node.stroke?.width;
    case "trimStart":
    case "trimOffset":
      return node.stroke?.[property] ?? 0;
    case "trimEnd":
      return node.stroke?.trimEnd ?? 1;
    case "opacity":
      return node.opacity ?? 1;
    case "scaleX":
    case "scaleY":
      return node.transform?.[property] ?? 1;
    default:
      return node.transform?.[property] ?? 0;
  }
}

function withValue(d: Draft, { property }: DraftTrack, value: number | string): Draft {
  const number = value as number;
  switch (property) {
    case "d":
      return { ...d, shape: { type: "path", d: value as string } };
    case "fillColor":
      return { ...d, fill: value as string };
    case "strokeColor":
      return { ...d, stroke: { width: 1, ...d.stroke, color: value as string } };
    case "strokeWidth":
      return { ...d, stroke: { ...d.stroke, width: number } };
    case "trimStart":
    case "trimEnd":
    case "trimOffset":
      return { ...d, stroke: { width: 1, ...d.stroke, [property]: number } };
    case "opacity":
      return { ...d, opacity: number };
    default:
      return { ...d, transform: { ...d.transform, [property]: number } };
  }
}

function writeNode(d: Draft, id: string): Node {
  const turned = ["rotation", "skewX", "scaleX", "scaleY"].some((key) => key in cleanTransform(d.transform)) || d.tracks.some((t) => ["rotation", "scaleX", "scaleY"].includes(t.property));
  const transform = cleanTransform(d.transform);
  if (!turned) {
    // Without anything to turn around it, a pivot does nothing.
    delete transform.pivotX;
    delete transform.pivotY;
  }
  return {
    id,
    ...(d.name && d.name !== id && { name: d.name }),
    ...d.shape,
    ...(d.hidden && { visible: false }),
    ...(d.opacity !== 1 && { opacity: round(d.opacity, 4) }),
    ...(Object.keys(transform).length > 0 && { transform }),
    ...(d.fill && { fill: d.fill }),
    ...(d.fill && d.fillRule === "evenodd" && { fillRule: d.fillRule }),
    ...(d.stroke && { stroke: cleanStroke(d.stroke) }),
    ...(d.clipPath !== undefined && { clipPath: d.clipPath }),
  };
}

/** Rounded, and without what is the default anyway. */
function cleanTransform(transform: Transform): Transform {
  const entries = Object.entries(transform).map(([key, v]) => [key, round(v as number, 4)] as const);
  return Object.fromEntries(entries.filter(([key, v]) => v !== (key.startsWith("scale") ? 1 : 0)));
}

function cleanStroke({ trimStart = 0, trimEnd = 1, trimOffset = 0, width, ...rest }: Stroke): Stroke {
  return {
    ...rest,
    width: Math.max(0, round(width, 4)),
    ...(trimStart !== 0 && { trimStart: round(trimStart, 4) }),
    ...(trimEnd !== 1 && { trimEnd: round(trimEnd, 4) }),
    ...(trimOffset !== 0 && { trimOffset: round(trimOffset, 4) }),
  };
}

/** `#rrggbb`, or `#rrggbbaa` when it can be seen through. All four go from 0 to 1. */
export function hex([r = 0, g = 0, b = 0, a = 1]: readonly number[]): string {
  const pair = (v: number): string => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0");
  const alpha = pair(a);
  return `#${pair(r)}${pair(g)}${pair(b)}${alpha === "ff" ? "" : alpha}`;
}

/** Stops in order, within 0 to 1, as the format wants them. */
export function stops(list: readonly { offset: number; color: readonly number[] }[]): Gradient["stops"] {
  const sorted = list.map((s) => ({ offset: Math.min(1, Math.max(0, s.offset)), color: s.color })).sort((a, b) => a.offset - b.offset);
  return sorted.map((s) => ({ offset: round(s.offset, 4), color: hex(s.color) }));
}
