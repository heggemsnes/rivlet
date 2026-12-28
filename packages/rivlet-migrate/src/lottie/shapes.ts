/**
 * The contents of shape layers. In Lottie a paint colours every path above it in its group, also
 * those in groups within, and a trim cuts every path above it. Here each paint becomes a node with
 * the outline of all its paths.
 */
import { type Draft, draft, type DraftTrack, group, hex, mergePaints, stops } from "../draft.js";
import { contour, type Contour, ellipse, isIdentity, type Layout, layoutOf, outlineFrom, pathData, type Point, pointsOf, reverseContour, round, transformOutline, type Vertex } from "../geometry.js";
import { type Channel, constant, sample, varies } from "../keyframes.js";
import type { Gradient, Shape, Stroke } from "../types.js";
import type { ShapeItem } from "./format.js";
import { FINE, initial, mapped, type Scene } from "./scene.js";
import { isStill, matrixAtStart, matrixOf, placements, readMoves } from "./transform.js";

export type Trim = { start: Channel; end: Channel; offset: Channel; /** Cuts each path for itself. */ each: boolean };
export type Piece = {
  points: Channel;
  layout: Layout;
  /** The same as a shape of its own kind, when it is one and stands still. */
  plain?: Shape | undefined;
  /** The closest first. */
  trims: readonly Trim[];
  holes: boolean;
};

const PAINTS: ReadonlySet<string> = new Set(["fl", "st", "gf", "gs"]);
const UNSUPPORTED: Readonly<Record<string, readonly [code: string, message: string]>> = {
  rp: ["lottie-repeater", "Repeaters are not supported; there is one copy."],
  rd: ["lottie-round-corners", "The round corners modifier is not supported; the corners are as drawn."],
  pb: ["lottie-pucker-bloat", "Pucker and bloat are not supported."],
  tw: ["lottie-twist", "Twist is not supported."],
  op: ["lottie-offset-path", "Offset paths are not supported."],
  zz: ["lottie-zig-zag", "Zig zag is not supported."],
};

export class ShapeList {
  private readonly trims: { index: number; trim: Trim }[];
  private readonly groups = new Map<number, ShapeList>();
  private readonly outlines = new Map<string, { shape: Shape; tracks: DraftTrack[] }>();
  private known: { index: number; piece: Piece }[] | undefined;
  private readonly items: readonly ShapeItem[];

  constructor(
    private readonly scene: Scene,
    items: readonly ShapeItem[],
    private readonly path: string,
    /** Trims further out, which cut the paths in here too. */
    private readonly outer: readonly Trim[] = [],
  ) {
    this.items = items.filter((item) => item && !item.hd);
    this.trims = this.items.flatMap((item, index) => {
      const trim = item.ty === "tm" ? this.readTrim(item) : undefined;
      return trim ? [{ index, trim }] : [];
    });
    this.items.forEach((item, index) => {
      const problem = UNSUPPORTED[item.ty];
      if (problem) scene.report.warn(...problem, this.at(item));
      if (typeof item.bm === "number" && item.bm !== 0) scene.report.warn("lottie-blend-mode", "Blend modes are not supported; it is drawn normally.", this.at(item));
      if (item.ty === "mm" && (item.mm === 3 || item.mm === 4)) {
        scene.report.warn("lottie-merge-paths", item.mm === 3 ? "Paths are not subtracted from each other; where they overlap there is a hole." : "Paths are not intersected with each other; all of them are drawn.", this.at(item));
      }
      if (item.ty === "gr") this.groups.set(index, new ShapeList(scene, item.it ?? [], this.at(item), [...this.trimsAfter(index), ...outer]));
    });
    this.warnAboutSequences();
  }

  private at(item: ShapeItem): string {
    return `${this.path} > ${item.nm ?? item.ty}`;
  }
  private trimsAfter(index: number): Trim[] {
    return this.trims.filter((t) => t.index > index).map((t) => t.trim);
  }

  /** A trim that goes through several paths in turn needs them all in one node. */
  private warnAboutSequences(): void {
    for (const { index, trim } of this.trims) {
      const inner = [...this.groups].filter(([i, list]) => i < index && list.paints);
      if (!trim.each && inner.length > 0 && this.pieces.filter((p) => p.index < index).length > 1) {
        this.scene.report.warn("lottie-trim", "A trim that goes through several groups in turn is applied to each of them at the same time.", this.path);
      }
    }
  }

  get paints(): boolean {
    return this.items.some((item) => PAINTS.has(item.ty)) || [...this.groups.values()].some((list) => list.paints);
  }
  get fills(): boolean {
    return this.items.some((item) => item.ty === "fl" || item.ty === "gf") || [...this.groups.values()].some((list) => list.fills);
  }

  /** The opacity that all fills in here share. */
  get fillOpacity(): Channel | "different" {
    const found = this.items.flatMap((item, i): (Channel | "different")[] => {
      if (item.ty === "fl" || item.ty === "gf") return [this.opacity(item, this.at(item))];
      const list = this.groups.get(i);
      if (!list?.fills) return [];
      const own = this.opacity(transformOf(item) ?? { ty: "tr" }, this.at(item));
      const inner = list.fillOpacity;
      return [inner === "different" || (varies(own) && varies(inner)) ? "different" : this.scene.fuse([own, inner], ([a], [b]) => [a! * b!], { tolerance: FINE.opacity })];
    });
    const [first = constant([1])] = found;
    return found.every((other) => JSON.stringify(other) === JSON.stringify(first)) ? first : "different";
  }

  /** Every path in here, in these coordinates, with the place of the item that it is in. */
  get pieces(): { index: number; piece: Piece }[] {
    if (this.known) return this.known;
    this.known = this.items.flatMap((item, index) => {
      const holes = this.items.some((other, i) => i > index && other.ty === "mm" && (other.mm === 5 || other.mm === 3));
      return this.piecesOf(item, index).map((piece) => ({ index, piece: holes ? { ...piece, holes } : piece }));
    });
    return this.known;
  }

  private piecesOf(item: ShapeItem, index: number): Piece[] {
    const inner = this.groups.get(index);
    if (inner) return inner.placedPieces(item);
    const read = this.readPath(item);
    return read ? [{ ...read, trims: this.combined([...this.trimsAfter(index), ...this.outer]), holes: false }] : [];
  }

  private readonly pairs = new Map<Trim, Map<Trim, Trim>>();
  /** A trim of what another trim has left is a trim too, as long as neither goes around the corner. */
  private combined(trims: readonly Trim[]): Trim[] {
    const [first, second, ...rest] = trims;
    if (!first || !second) return [...trims];
    const known = this.pairs.get(first)?.get(second);
    if (known) return this.combined([known, ...rest]);
    if ([first, second].some((t) => varies(t.offset) || initial(t.offset) % 1 !== 0)) {
      this.scene.report.warn("lottie-trim", "Of several trims on one path with an offset, only the closest is used.", this.path);
      return [first];
    }
    const inside = (which: "start" | "end"): Channel => this.scene.fuse([first.start, first.end, second[which]], ([a], [b], [part]) => [a! + (b! - a!) * part!], { tolerance: FINE.trim });
    const made: Trim = { start: inside("start"), end: inside("end"), offset: first.offset, each: first.each };
    this.pairs.set(first, (this.pairs.get(first) ?? new Map<Trim, Trim>()).set(second, made));
    return this.combined([made, ...rest]);
  }

  /** The pieces after the transform of the group itself. */
  private placedPieces(item: ShapeItem): Piece[] {
    const moves = readMoves(this.scene, transformOf(item), this.at(item));
    const still = isStill(moves);
    if (still && isIdentity(matrixAtStart(moves))) return this.pieces.map((p) => p.piece);
    return this.pieces.map(({ piece }) => {
      const points = this.scene.fuse([piece.points, ...moves.channels], (first, ...rest) => pointsOf(transformOutline(outlineFrom(piece.layout, first), matrixOf(moves, rest.map((v) => v[0]!)))));
      return { ...piece, points, plain: undefined };
    });
  }

  /** The nodes that draw this, the lowest first. */
  draw(): Draft[] {
    const drafts: Draft[] = [];
    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i]!;
      if (item.ty === "gr") drafts.push(...this.drawGroup(item, this.groups.get(i)!));
      else if (PAINTS.has(item.ty)) drafts.push(...this.paint(item, i));
    }
    const merged = mergePaints(drafts);
    // A node on its own takes the name of the group it is in.
    if (merged.length === 1) return merged;
    return merged.map((d) => (d.shape.type === "group" ? d : { ...d, name: d.fill ? "fill" : "stroke" }));
  }

  private drawGroup(item: ShapeItem, list: ShapeList): Draft[] {
    const children = list.draw();
    if (children.length === 0) return [];
    const transform = transformOf(item);
    const parts = placements(this.scene, readMoves(this.scene, transform, this.at(item)));
    const opacity = mapped(this.scene.number(transform?.o, 100, `${this.at(item)}.o`, FINE.opacity * 100), (v) => v / 100);
    const inner = group({ opacity: initial(opacity), tracks: this.scene.track("opacity", opacity), children });
    const made = parts.reduceRight<Draft>((child, part) => group({ ...part, children: [child] }), inner);
    return [{ ...made, name: item.nm }];
  }

  // Paths

  private readPath(item: ShapeItem): Pick<Piece, "points" | "layout" | "plain"> | undefined {
    const { scene } = this;
    const path = this.at(item);
    const back = item.d === 3;
    const turned = (c: Contour): Contour => (back ? reverseContour(c) : c);
    const parametric = (channels: readonly Channel[], make: (values: number[]) => Contour, plain?: (values: number[]) => Shape | undefined) => {
      const values = (all: readonly (readonly number[])[]): number[] => all.map((v) => v[0]!);
      const layout = layoutOf([make(channels.map(initial))]);
      const still = !channels.some(varies);
      return { points: scene.fuse(channels, (...all) => turned(make(values(all))).points), layout, ...(still && { plain: plain?.(channels.map(initial)) }) };
    };
    switch (item.ty) {
      case "sh": {
        const read = scene.outline(item.ks, path);
        return read && { points: read.channel, layout: read.layout };
      }
      case "rc": {
        const radius = scene.number(item.r, 0, `${path}.r`);
        const rounded = radius.some((key) => key.value[0]! > 0);
        const channels = [...scene.position(item.p, `${path}.p`), ...scene.numbers(item.s, [0, 0], `${path}.s`), radius];
        return parametric(channels, (v) => rectangle(v, rounded), ([cx = 0, cy = 0, w = 0, h = 0, r = 0]) => {
          if (w <= 0 || h <= 0) return undefined;
          const rx = round(Math.min(Math.max(0, r), w / 2, h / 2));
          return { type: "rect", x: round(cx - w / 2), y: round(cy - h / 2), w: round(w), h: round(h), ...(rx > 0 && { rx }) };
        });
      }
      case "el": {
        const channels = [...scene.position(item.p, `${path}.p`), ...scene.numbers(item.s, [0, 0], `${path}.s`)];
        return parametric(channels, ([cx = 0, cy = 0, w = 0, h = 0]) => ellipse(cx, cy, w / 2, h / 2), ([cx = 0, cy = 0, w = 0, h = 0]) => {
          if (w <= 0 || h <= 0) return undefined;
          const at = { cx: round(cx), cy: round(cy) };
          return Math.abs(w - h) < 1e-3 ? { type: "circle", ...at, r: round(w / 2) } : { type: "ellipse", ...at, rx: round(w / 2), ry: round(h / 2) };
        });
      }
      case "sr": {
        const count = scene.number(item.pt, 5, `${path}.pt`);
        if (varies(count)) scene.report.warn("lottie-star-points", "The number of points of a star or polygon cannot change; it stays as at the start.", path);
        const corners = Math.min(500, Math.max(0, Math.floor(initial(count))));
        if (corners < 2) return undefined;
        const star = item.sy !== 2;
        const channels = [
          ...scene.position(item.p, `${path}.p`), scene.number(item.r, 0, `${path}.r`, FINE.rotation), scene.number(item.or, 0, `${path}.or`),
          scene.number(item.os, 0, `${path}.os`), scene.number(item.ir, 0, `${path}.ir`), scene.number(item.is, 0, `${path}.is`),
        ];
        const rounded = [channels[4]!, channels[6]!].some((c) => c.some((key) => key.value[0] !== 0));
        return parametric(channels, (v) => polystar(v, corners, star, rounded));
      }
      default:
        return undefined;
    }
  }

  private readTrim(item: ShapeItem): Trim | undefined {
    const path = this.at(item);
    const part = (prop: ShapeItem["s"], fallback: number, name: string): Channel => mapped(this.scene.number(prop, fallback, `${path}.${name}`, FINE.trim * 100), (v) => Math.min(1, Math.max(0, v / 100)));
    let [start, end] = [part(item.s, 0, "s"), part(item.e, 100, "e")];
    const offset = mapped(this.scene.number(item.o, 0, `${path}.o`, FINE.trim * 360), (v) => v / 360);
    if (!varies(start) && !varies(end) && Math.abs(initial(end) - initial(start)) >= 1) return undefined;
    // They may pass each other, and what is in between is drawn either way.
    const times = [...start, ...end].map((key) => key.t);
    if (times.some((t) => sample(start, t)[0]! > sample(end, t)[0]!)) {
      const both = [start, end];
      const options = { tolerance: FINE.trim };
      start = this.scene.fuse(both, ([a], [b]) => [Math.min(a!, b!)], options);
      end = this.scene.fuse(both, ([a], [b]) => [Math.max(a!, b!)], options);
    }
    return { start, end, offset, each: item.m !== 2 };
  }

  // Paints

  /** The outline of some of the pieces in here. */
  private outlined(pieces: readonly Piece[], key: string, asPath: boolean): { shape: Shape; tracks: DraftTrack[] } {
    const [first] = pieces;
    if (!asPath && pieces.length === 1 && first?.plain) return { shape: first.plain, tracks: [] };
    const known = this.outlines.get(key);
    if (known) return known;
    const layout = pieces.flatMap((p) => p.layout);
    // Small drawings, which may be scaled up around here, need more decimals.
    const start = pieces.flatMap((p) => p.points.flatMap((k) => k.value)).reduce((most, v) => Math.max(most, Math.abs(v)), 0);
    const digits = start < 10 ? 4 : start < 100 ? 3 : 2;
    const points = pieces.length === 1 ? first!.points : this.scene.fuse(pieces.map((p) => p.points), (...all) => all.flat(), { tolerance: Math.min(this.scene.tolerance, Math.max(1e-4, start * 1e-3)) });
    const write = (value: readonly number[]): string => pathData(outlineFrom(layout, value), digits);
    const made = { shape: { type: "path", d: write(sample(points, 0)) } as const, tracks: this.scene.track("d", points, write) };
    this.outlines.set(key, made);
    return made;
  }

  private paint(item: ShapeItem, index: number): Draft[] {
    const { scene } = this;
    const path = this.at(item);
    const pieces = this.pieces.filter((p) => p.index < index).map((p) => p.piece);
    if (pieces.length === 0) return [];
    const isFill = item.ty === "fl" || item.ty === "gf";
    const color = item.ty === "fl" || item.ty === "st" ? this.readColor(item, isFill ? "fillColor" : "strokeColor", path) : this.readGradient(item, path);
    if (!color) return [];
    const { paint, opacity } = color;
    if (!varies(opacity) && initial(opacity) === 0) return [];
    const common = { opacity: initial(opacity), tracks: [...color.tracks, ...scene.track("opacity", opacity)] };

    if (isFill) {
      if (pieces.some((p) => p.trims.length > 0)) scene.report.warn("lottie-trimmed-fill", "A trimmed fill is drawn whole: only strokes can be trimmed.", path);
      const { shape, tracks } = this.outlined(pieces, `${pieces.length}`, false);
      const evenOdd = item.r === (2 as unknown) || pieces.some((p) => p.holes);
      return [draft(shape, { ...common, geometry: `${pieces.length}`, fill: paint, fillRule: evenOdd ? "evenodd" : "nonzero", tracks: [...tracks, ...common.tracks] })];
    }

    if (Array.isArray(item.d) && item.d.some((dash: { n?: string; v?: { k?: unknown } }) => dash?.n === "d" && dash.v?.k !== 0)) {
      scene.report.warn("lottie-dash", "Dashes are not supported; the line is whole.", path);
    }
    const width = scene.number(item.w, 1, `${path}.w`, scene.tolerance / 2);
    const [cap, join] = [([, , "round", "square"] as const)[item.lc ?? 1], ([, , "round", "bevel"] as const)[item.lj ?? 1]];
    // Trimmed differently, or each for itself, they need nodes of their own.
    const runs: Piece[][] = [];
    for (const piece of pieces) {
      const [trim] = piece.trims;
      const run = runs.find(([mate]) => mate!.trims[0] === trim);
      if (run && !trim?.each) run.push(piece);
      else runs.push([piece]);
    }
    return runs.reverse().map((run): Draft => {
      const [trim] = run[0]!.trims;
      const alone = runs.length > 1;
      const key = alone ? `run ${pieces.indexOf(run[0]!)} of ${pieces.length}` : `${pieces.length}`;
      const { shape, tracks } = this.outlined(run, key, trim !== undefined);
      const stroke: Stroke = {
        ...(typeof paint === "string" ? { color: paint } : { gradient: paint }),
        width: initial(width),
        ...(cap && { cap }),
        ...(join && { join }),
        ...(trim && { trimStart: initial(trim.start), trimEnd: initial(trim.end), trimOffset: initial(trim.offset) }),
      };
      const cuts = trim ? [...scene.track("trimStart", trim.start), ...scene.track("trimEnd", trim.end), ...scene.track("trimOffset", trim.offset)] : [];
      return draft(shape, { ...common, geometry: alone ? undefined : key, stroke, tracks: [...tracks, ...common.tracks, ...scene.track("strokeWidth", width), ...cuts] });
    });
  }

  private readColor(item: ShapeItem, property: "fillColor" | "strokeColor", path: string): Paint {
    const { scene } = this;
    let channels = scene.numbers(item.c, [0, 0, 0], `${path}.c`, FINE.color);
    // Old files count colours to 255.
    if (channels.some((c) => c.some((key) => key.value[0]! > 1.001))) channels = channels.map((c) => mapped(c, (v) => v / 255));
    const opacity = this.opacity(item, path);
    const both = channels.some(varies) && varies(opacity);
    const color = scene.fuse([...channels, both ? constant([1]) : opacity], (...v) => v.map((c) => c[0]!), { tolerance: FINE.color });
    return { paint: hex(sample(color, 0)), tracks: scene.track(property, color, hex), opacity: both ? opacity : constant([1]) };
  }

  private opacity(item: ShapeItem, path: string): Channel {
    return mapped(this.scene.number(item.o, 100, `${path}.o`, FINE.opacity * 100), (v) => v / 100);
  }

  private readGradient(item: ShapeItem, path: string): Paint | undefined {
    const { scene } = this;
    const count = item.g?.p ?? 0;
    const source = item.g?.k;
    // How many numbers there are is only known from the values.
    const [first] = Array.isArray(source?.k) ? source.k : [];
    const size = typeof first === "object" && first !== null ? [first.s].flat().length : Array.isArray(source?.k) ? source.k.length : 0;
    if (size < 4 || count < 1) return undefined;
    const values = scene.numbers(source, new Array<number>(size).fill(0), `${path}.g`, FINE.color);
    const [start, end] = [scene.position(item.s, `${path}.s`), scene.position(item.e, `${path}.e`)];
    const [length, angle] = [scene.number(item.h, 0, `${path}.h`), scene.number(item.a, 0, `${path}.a`)];
    if ([...values, ...start, ...end, length, angle].some(varies)) scene.report.warn("lottie-animated-gradient", "Gradients cannot be animated; this one stays as at the start.", path);

    const opacity = this.opacity(item, path);
    const see = varies(opacity) ? 1 : initial(opacity);
    const list = gradientStops(values.map(initial), count).map((s) => ({ ...s, color: [...s.color.slice(0, 3), s.color[3]! * see] }));
    const [x1, y1, x2, y2] = [...start, ...end].map((c) => round(initial(c))) as [number, number, number, number];
    let paint: Gradient = { type: "linearGradient", x1, y1, x2, y2, stops: stops(list) };
    if (item.t === 2) {
      const r = Math.max(0.001, round(Math.hypot(x2 - x1, y2 - y1)));
      const off = r * Math.min(0.99, Math.max(-0.99, initial(length) / 100));
      const way = Math.atan2(y2 - y1, x2 - x1) + (initial(angle) * Math.PI) / 180;
      const focus = off !== 0 && { fx: round(x1 + Math.cos(way) * off), fy: round(y1 + Math.sin(way) * off) };
      paint = { type: "radialGradient", cx: x1, cy: y1, r, ...focus, stops: stops(list) };
    }
    return { paint, tracks: [], opacity: varies(opacity) ? opacity : constant([1]) };
  }
}

type Paint = { paint: string | Gradient; tracks: DraftTrack[]; opacity: Channel };

const transformOf = (item: ShapeItem): ShapeItem | undefined => item.it?.find((inner) => inner?.ty === "tr");

/** From the right, just below the top corner, clockwise: where After Effects starts too. */
function rectangle([cx = 0, cy = 0, w = 0, h = 0, r = 0]: number[], rounded: boolean): Contour {
  const [left, top, right, bottom] = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
  if (!rounded) return contour([{ at: [right, top] }, { at: [right, bottom] }, { at: [left, bottom] }, { at: [left, top] }], true);
  const by = Math.max(0, Math.min(r, w / 2, h / 2));
  const near = by * (1 - 0.5519);
  return contour(
    [
      { at: [right, top + by], in: [right, top + near] },
      { at: [right, bottom - by], out: [right, bottom - near] },
      { at: [right - by, bottom], in: [right - near, bottom] },
      { at: [left + by, bottom], out: [left + near, bottom] },
      { at: [left, bottom - by], in: [left, bottom - near] },
      { at: [left, top + by], out: [left, top + near] },
      { at: [left + by, top], in: [left + near, top] },
      { at: [right - by, top], out: [right - near, top] },
    ],
    true,
  );
}

function polystar([cx = 0, cy = 0, rotation = 0, outer = 0, outerRound = 0, inner = 0, innerRound = 0]: number[], corners: number, star: boolean, rounded: boolean): Contour {
  const count = star ? corners * 2 : corners;
  const vertices = Array.from({ length: count }, (_, i): Vertex => {
    const [radius, roundness] = star && i % 2 ? [inner, innerRound] : [outer, outerRound];
    const angle = -Math.PI / 2 + (rotation * Math.PI) / 180 + (i / count) * 2 * Math.PI;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const at: Point = [cx + radius * cos, cy + radius * sin];
    if (!rounded) return { at };
    const reach = ((2 * Math.PI * radius) / (count * (star ? 2 : 4))) * (roundness / 100);
    return { at, in: [at[0] + sin * reach, at[1] - cos * reach], out: [at[0] - sin * reach, at[1] + cos * reach] };
  });
  return contour(vertices, true);
}

/** Colours and opacities have stops of their own in Lottie. Here every stop gets both. */
function gradientStops(values: readonly number[], count: number): { offset: number; color: number[] }[] {
  const colors = Array.from({ length: count }, (_, i) => ({ offset: values[4 * i] ?? 0, value: [1, 2, 3].map((k) => values[4 * i + k] ?? 0) }));
  const alphas: { offset: number; value: number[] }[] = [];
  for (let i = 4 * count; i + 1 < values.length; i += 2) alphas.push({ offset: values[i]!, value: [values[i + 1]!] });
  const at = (list: readonly { offset: number; value: number[] }[], offset: number, fallback: number[]): number[] => {
    const next = list.findIndex((s) => s.offset >= offset);
    const [from, to] = [list[Math.max(0, next - 1)], list[next < 0 ? list.length - 1 : next]];
    if (!from || !to) return fallback;
    if (next < 0 || to.offset <= from.offset) return to.value;
    const part = Math.max(0, (offset - from.offset) / (to.offset - from.offset));
    return next === 0 ? to.value : from.value.map((v, i) => v + (to.value[i]! - v) * part);
  };
  const extra = alphas.filter((a) => !colors.some((c) => Math.abs(c.offset - a.offset) < 1e-4));
  return [...colors.map((c) => ({ offset: c.offset, color: [...c.value, ...at(alphas, c.offset, [1])] })), ...extra.map((a) => ({ offset: a.offset, color: [...at(colors, a.offset, [0, 0, 0]), ...a.value] }))]
    .sort((a, b) => a.offset - b.offset);
}
