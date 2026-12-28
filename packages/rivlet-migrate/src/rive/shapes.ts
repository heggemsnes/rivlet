/** Paths and paints: what a shape in an artboard looks like. */
import { type Draft, draft, type DraftTrack, hex, mergePaints, stops } from "../draft.js";
import {
  apply, type Contour, contour, ellipse, IDENTITY, inverse, isIdentity, type Layout, layoutOf, type Matrix, type Outline, outlineFrom,
  pathData, type Point, pointsOf, round, times, transformOutline, type Vertex,
} from "../geometry.js";
import type { Gradient, Shape, Stroke } from "../types.js";
import { Prop, Type } from "./keys.js";
import { type Get, rgba, type Scope, tracks } from "./scope.js";

/** The outline of one path, in the coordinates of the slot `space`. */
export type PathReader = (get: Get, space: number) => Contour;

/** All paths that belong to a shape and are shown. */
export function pathsOf(scope: Scope, shape: number): number[] {
  const own = (slot: number): number[] =>
    (scope.children[slot] ?? []).flatMap((child) => {
      const object = scope.object(child);
      if (!object || object.is(Type.Shape)) return [];
      return [...(object.is(Type.Path) ? [child] : []), ...own(child)];
    });
  return own(shape);
}

export function readPath(scope: Scope, path: number): PathReader {
  const skin = (scope.children[path] ?? []).find((slot) => scope.object(slot)?.type === Type.Skin);
  if (skin !== undefined) return skinned(scope, path, skin);
  const vertices = verticesOf(scope, path);
  const closed = isClosed(scope, path);
  return (get, space) => transformOutline([outline(vertices(get), closed)], placed(scope, get, path, space))[0]!;
}

/** From a path's own coordinates to those of `space`, which need not be above it. */
function placed(scope: Scope, get: Get, path: number, space: number): Matrix {
  const common = scope.commonAncestor([path, space]);
  const up = scope.upTo(get, path, common);
  if (common === space) return up;
  return times(inverse(scope.upTo(get, space, common)) ?? IDENTITY, up);
}

function isClosed(scope: Scope, path: number): boolean {
  const object = scope.object(path)!;
  return object.is(Type.ParametricPath) || object.flag(Prop.isClosed, false);
}

/** A corner, or a vertex with control points. `bones` says which parts of the skin pull at it. */
type Corner = Vertex & { radius: number; rounded: boolean; bones?: { at: Pull; in: Pull; out: Pull } | undefined };
type Pull = { values: number; indices: number };

function verticesOf(scope: Scope, path: number): (get: Get) => Corner[] {
  const object = scope.object(path)!;
  if (object.is(Type.ParametricPath)) return parametric(scope, path);
  const slots = (scope.children[path] ?? []).filter((slot) => scope.object(slot)?.is(Type.PathVertex));
  return (get) => slots.map((slot) => vertex(scope, get, slot));
}

function vertex(scope: Scope, get: Get, slot: number): Corner {
  const object = scope.object(slot)!;
  const [x, y] = [get(slot, Prop.vertexX, 0), get(slot, Prop.vertexY, 0)];
  const reach = (angle: number, length: number): Point => [x + Math.cos(angle) * length, y + Math.sin(angle) * length];
  const weight = (scope.children[slot] ?? []).map((child) => scope.object(child)).find((child) => child?.is(Type.Weight));
  const pull = (values: number, indices: number): Pull => ({ values: weight?.number(values, 255) ?? 0, indices: weight?.number(indices, 1) ?? 0 });
  const bones = weight && {
    at: pull(Prop.weightValues, Prop.weightIndices),
    in: pull(Prop.inValues, Prop.inIndices),
    out: pull(Prop.outValues, Prop.outIndices),
  };
  const corner = { at: [x, y] as Point, radius: 0, rounded: false, bones };
  switch (object.type) {
    case Type.CubicDetachedVertex:
      return {
        ...corner,
        in: reach(get(slot, Prop.inRotation, 0), get(slot, Prop.inDistance, 0)),
        out: reach(get(slot, Prop.outRotation, 0), get(slot, Prop.outDistance, 0)),
      };
    case Type.CubicAsymmetricVertex: {
      const angle = get(slot, Prop.asymmetricRotation, 0);
      return { ...corner, in: reach(angle, -get(slot, Prop.asymmetricIn, 0)), out: reach(angle, get(slot, Prop.asymmetricOut, 0)) };
    }
    case Type.CubicMirroredVertex: {
      const [angle, length] = [get(slot, Prop.mirroredRotation, 0), get(slot, Prop.mirroredDistance, 0)];
      return { ...corner, in: reach(angle, -length), out: reach(angle, length) };
    }
    default:
      return { ...corner, radius: get(slot, Prop.vertexRadius, 0), rounded: isRounded(scope, slot, Prop.vertexRadius) };
  }
}

/** Whether a corner is ever round. Decides how many pieces the path has, so it must not change. */
function isRounded(scope: Scope, slot: number, property: number): boolean {
  if ((scope.object(slot)?.number(property, 0) ?? 0) !== 0) return true;
  return Array.from({ length: scope.clips }, (_, clip) => scope.channel(clip, slot, property)).some((c) => c?.some((key) => key.value[0] !== 0));
}

function parametric(scope: Scope, path: number): (get: Get) => Corner[] {
  const object = scope.object(path)!;
  const box = (get: Get): { x: number; y: number; w: number; h: number } => {
    const [w, h] = [get(path, Prop.pathWidth, 0), get(path, Prop.pathHeight, 0)];
    return { x: -get(path, Prop.pathOriginX, 0.5) * w, y: -get(path, Prop.pathOriginY, 0.5) * h, w, h };
  };
  const sharp = (x: number, y: number, radius = 0, rounded = false): Corner => ({ at: [x, y], radius, rounded });

  if (object.type === Type.Ellipse) {
    return (get) => {
      const { x, y, w, h } = box(get);
      const p = ellipse(x + w / 2, y + h / 2, w / 2, h / 2).points;
      const point = (i: number): Point => [p[2 * i]!, p[2 * i + 1]!];
      return [0, 1, 2, 3].map((i) => ({ at: point(3 * i), out: point(3 * i + 1), in: point(i === 0 ? 11 : 3 * i - 1), radius: 0, rounded: false }));
    };
  }
  if (object.type === Type.Triangle) {
    return (get) => {
      const { x, y, w, h } = box(get);
      return [sharp(x + w / 2, y), sharp(x + w, y + h), sharp(x, y + h)];
    };
  }
  if (object.is(Type.Polygon)) {
    const star = object.type === Type.Star;
    const count = Math.min(500, Math.max(0, object.number(Prop.polygonPoints, 5))) * (star ? 2 : 1);
    const rounded = isRounded(scope, path, Prop.polygonRadius);
    return (get) => {
      const { x, y, w, h } = box(get);
      const inner = star ? get(path, Prop.starInner, 0.5) : 1;
      const radius = get(path, Prop.polygonRadius, 0);
      return Array.from({ length: count }, (_, i) => {
        const [angle, reach] = [(i / count) * 2 * Math.PI - Math.PI / 2, i % 2 ? inner : 1];
        return sharp(x + w / 2 + (Math.cos(angle) * w * reach) / 2, y + h / 2 + (Math.sin(angle) * h * reach) / 2, radius, rounded);
      });
    };
  }
  const linked = object.flag(Prop.linkCorners, true);
  const corner = (own: number): number => (linked ? Prop.cornerTL : own);
  const corners = [Prop.cornerTL, corner(Prop.cornerTR), corner(Prop.cornerBR), corner(Prop.cornerBL)];
  const rounded = corners.map((property) => isRounded(scope, path, property));
  return (get) => {
    const { x, y, w, h } = box(get);
    const places: Point[] = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    return places.map(([px, py], i) => sharp(px, py, get(path, corners[i]!, 0), rounded[i]));
  };
}

/** Cuts round corners into two vertices with a curve in between, as the Rive runtime does. */
function outline(corners: readonly Corner[], closed: boolean): Contour {
  if (corners.length < 2) return { closed, points: [] };
  const vertices = corners.flatMap((corner, i): Vertex[] => {
    if (!corner.rounded) return [corner];
    const [before, after] = [corners[(i + corners.length - 1) % corners.length]!, corners[(i + 1) % corners.length]!];
    const towards = (to: Point): { way: Point; length: number } => {
      const [dx, dy] = [to[0] - corner.at[0], to[1] - corner.at[1]];
      const length = Math.hypot(dx, dy);
      return { way: length > 0 ? [dx / length, dy / length] : [0, 0], length };
    };
    const [back, on] = [towards(before.out ?? before.at), towards(after.in ?? after.at)];
    const radius = Math.min(back.length / 2, on.length / 2, Math.abs(corner.radius));
    const angle = Math.abs(Math.atan2(back.way[0] * on.way[1] - back.way[1] * on.way[0], back.way[0] * on.way[0] + back.way[1] * on.way[1]));
    const ideal = Math.min(radius, (4 / 3) * Math.tan(angle / 4) * radius * (angle < Math.PI / 2 ? 1 + Math.cos(angle) : 2 - Math.sin(angle)));
    const along = (way: Point, by: number): Point => [corner.at[0] + way[0] * by, corner.at[1] + way[1] * by];
    return [
      { at: along(back.way, radius), out: along(back.way, radius - ideal) },
      { at: along(on.way, radius), in: along(on.way, radius - ideal) },
    ];
  });
  return contour(vertices, closed);
}

/** A path that bones pull at. Its points come out in artboard coordinates, whatever it is in. */
function skinned(scope: Scope, path: number, skin: number): PathReader {
  const vertices = verticesOf(scope, path);
  const closed = isClosed(scope, path);
  // xx, yx, xy, yy, tx, ty in the file; x' = xx·x + yx·y.
  const matrix = (slot: number, first: number): Matrix => {
    const read = (i: number, fallback: number): number => scope.object(slot)?.number(first + i, fallback) ?? fallback;
    return [read(0, 1), read(2, 0), read(1, 0), read(3, 1), read(4, 0), read(5, 0)];
  };
  const bind = matrix(skin, Prop.skinXX);
  const tendons = (scope.children[skin] ?? []).flatMap((slot) => {
    const tendon = scope.object(slot);
    if (tendon?.type !== Type.Tendon) return [];
    return [{ bone: tendon.id(Prop.boneId), unbind: inverse(matrix(slot, Prop.tendonXX)) ?? IDENTITY }];
  });
  return (get, space) => {
    // Everything above what the bones and the space share cancels out.
    const common = scope.commonAncestor([space, ...tendons.map((t) => t.bone)]);
    const back = inverse(scope.upTo(get, space, common)) ?? IDENTITY;
    // The first is for points that no bone pulls at. Those stay where they are in the artboard.
    const still = inverse(times(scope.upTo(get, common, 0), scope.upTo(get, space, common))) ?? IDENTITY;
    const pulls: Matrix[] = [
      still,
      ...tendons.map(({ bone, unbind }) => times(times(back, scope.upTo(get, bone, common)), unbind)),
    ];
    const pull = (point: Point | undefined, { values, indices }: Pull): Point | undefined => {
      if (!point) return undefined;
      const sum = [0, 0, 0, 0, 0, 0];
      for (let shift = 0; shift < 4; shift++) {
        const weight = Math.floor(values / 256 ** shift) % 256;
        const m = pulls[Math.floor(indices / 256 ** shift) % 256];
        if (weight > 0 && m) m.forEach((v, i) => (sum[i]! += (v * weight) / 255));
      }
      return apply(sum as unknown as Matrix, apply(bind, point));
    };
    const free: Pull = { values: 255, indices: 0 };
    const moved = vertices(get).map((v): Corner => ({
      ...v,
      at: pull(v.at, v.bones?.at ?? free)!,
      in: pull(v.in, v.bones?.in ?? free),
      out: pull(v.out, v.bones?.out ?? free),
    }));
    return outline(moved, closed);
  };
}
const isStraightBox = (m: Matrix): boolean => isIdentity([m[0], m[1], m[2], m[3], 0, 0]);

/** A shape of its own kind when the path is one, never changes, and is not turned. */
function primitive(scope: Scope, paths: readonly number[], shape: number): Shape | undefined {
  const [path] = paths;
  const object = path === undefined ? undefined : scope.object(path);
  if (path === undefined || paths.length !== 1 || !object) return undefined;
  if (object.type !== Type.Ellipse && object.type !== Type.Rectangle) return undefined;
  const numbers = scope.derive((get) => {
    const m = placed(scope, get, path, shape);
    const [w, h] = [get(path, Prop.pathWidth, 0), get(path, Prop.pathHeight, 0)];
    const corners = [Prop.cornerTL, Prop.cornerTR, Prop.cornerBL, Prop.cornerBR].map((p) => get(path, p, 0));
    return [...m, w, h, get(path, Prop.pathOriginX, 0.5), get(path, Prop.pathOriginY, 0.5), ...corners];
  });
  if (numbers.channels.size > 0) return undefined;
  const [a, b, c, d, e, f, w, h, ox, oy, tl, tr, bl, br] = numbers.base as [number, number, number, number, number, number, number, number, number, number, number, number, number, number];
  if (!isStraightBox([a, b, c, d, e, f]) || w <= 0 || h <= 0) return undefined;
  const [x, y] = [e - ox * w, f - oy * h];
  if (object.type === Type.Ellipse) {
    const [cx, cy] = [round(x + w / 2), round(y + h / 2)];
    return Math.abs(w - h) < 1e-3 ? { type: "circle", cx, cy, r: round(w / 2) } : { type: "ellipse", cx, cy, rx: round(w / 2), ry: round(h / 2) };
  }
  if (tl < 0 || (!object.flag(Prop.linkCorners, true) && [tr, bl, br].some((r) => r !== tl))) return undefined;
  const rx = round(Math.min(tl, w / 2, h / 2));
  return { type: "rect", x: round(x), y: round(y), w: round(w), h: round(h), ...(rx > 0 && { rx }) };
}

const CAPS = [undefined, "round", "square"] as const;
const JOINS = [undefined, "round", "bevel"] as const;

/** The nodes that draw a shape, in its own coordinates, the lowest first. */
export function paintShape(scope: Scope, shape: number): Draft[] {
  const paths = pathsOf(scope, shape);
  const paints = (scope.children[shape] ?? []).filter((slot) => scope.object(slot)?.is(Type.ShapePaint));
  if (paths.length === 0 || paints.length === 0) return [];
  const parts = paths.map((path) => readPath(scope, path));
  const plain = primitive(scope, paths, shape);
  return paintOutlines(scope, shape, paints, parts, plain);
}

/** The background of an artboard, in the coordinates of what is in it. */
export function paintArtboard(scope: Scope): Draft[] {
  const { board } = scope;
  const [w, h] = [board.object.number(Prop.width, 0), board.object.number(Prop.height, 0)];
  const paints = (scope.children[0] ?? []).filter((slot) => scope.object(slot)?.is(Type.ShapePaint));
  if (paints.length === 0 || w <= 0 || h <= 0) return [];
  const [x, y] = [-board.object.number(Prop.originX, 0) * w, -board.object.number(Prop.originY, 0) * h];
  const corners: Vertex[] = [{ at: [x, y] }, { at: [x + w, y] }, { at: [x + w, y + h] }, { at: [x, y + h] }];
  const box: Shape = { type: "rect", x: round(x), y: round(y), w: round(w), h: round(h) };
  return paintOutlines(scope, 0, paints, [() => contour(corners, true)], box).map((d) => ({ ...d, name: "Background" }));
}

type Geometry = { shape: Shape; tracks: DraftTrack[] };

function paintOutlines(scope: Scope, shape: number, paints: readonly number[], parts: readonly PathReader[], plain: Shape | undefined): Draft[] {
  const cache = new Map<string, Geometry>();
  /** The outline of some of the paths as path data, with a track for each clip that changes it. */
  const outlined = (some: readonly PathReader[], key: string): Geometry => {
    const known = cache.get(key);
    if (known) return known;
    const all = (get: Get): Outline => some.map((read) => read(get, shape));
    let layout: Layout = [];
    const points = scope.derive((get) => {
      const now = all(get);
      if (layout.length === 0) layout = layoutOf(now);
      return pointsOf(now);
    });
    const write = (value: readonly number[]): string => pathData(outlineFrom(layout, value));
    const made: Geometry = { shape: { type: "path", d: write(points.base) }, tracks: tracks(points, "d", 0, write) };
    cache.set(key, made);
    return made;
  };
  const whole = outlined(parts, "all");

  const drafts = paints.flatMap((slot): Draft[] => {
    const object = scope.object(slot)!;
    const color = readColor(scope, slot);
    if (!color) return [];
    const visible = scope.derive((get) => [get(slot, Prop.paintVisible, 1) * (color.fades ? get(color.fades, Prop.gradientOpacity, 1) : 1)]);
    if (visible.channels.size === 0 && visible.base[0] === 0) return [];
    if (object.number(Prop.blendMode, 3) !== 3 && object.has(Prop.blendMode)) blendWarning(scope, shape);
    const effects = (scope.children[slot] ?? []).filter((child) => scope.object(child)?.type === Type.TrimPath);
    const opacity = { opacity: visible.base[0]!, tracks: tracks(visible, "opacity") };

    if (object.type === Type.Fill) {
      if (effects.length > 0) scope.report.warn("rive-trimmed-fill", "A trimmed fill is drawn whole: only strokes can be trimmed.", scope.nameOf(shape));
      const geometry = plain ? { shape: plain, tracks: [] } : whole;
      return [
        draft(geometry.shape, {
          geometry: "all",
          fill: color.paint,
          fillRule: object.number(Prop.fillRule, 0) === 1 ? "evenodd" : "nonzero",
          opacity: opacity.opacity,
          tracks: [...geometry.tracks, ...tracksOfColor(color, "fillColor"), ...opacity.tracks],
        }),
      ];
    }
    if (object.type !== Type.Stroke) return [];
    if (!object.flag(Prop.affectsStroke, true)) scope.report.warn("rive-stroke-scale", "A stroke that keeps its width when its shape is scaled will follow the scale instead.", scope.nameOf(shape));
    const width = scope.derive((get) => [get(slot, Prop.thickness, 1)]);
    const [cap, join] = [CAPS[object.number(Prop.cap, 0)], JOINS[object.number(Prop.join, 0)]];
    const trim = effects[0] === undefined ? undefined : readTrim(scope, effects[0], shape);
    if (effects.length > 1) scope.report.warn("rive-trim", "Only the first of several trims on one stroke is used.", scope.nameOf(shape));
    const stroke: Stroke = {
      ...(typeof color.paint === "string" ? { color: color.paint } : { gradient: color.paint }),
      width: width.base[0]!,
      ...(cap && { cap }),
      ...(join && { join }),
      ...trim?.stroke,
    };
    // Trimmed each for itself, every path needs a node of its own.
    const apart = trim?.each && parts.length > 1;
    const geometries = apart ? parts.map((part, i) => outlined([part], String(i))) : [trim || !plain ? whole : { shape: plain, tracks: [] }];
    return geometries.map((geometry) =>
      draft(geometry.shape, {
        geometry: apart ? undefined : "all",
        stroke,
        opacity: opacity.opacity,
        tracks: [...geometry.tracks, ...tracksOfColor(color, "strokeColor"), ...tracks(width, "strokeWidth"), ...(trim?.tracks ?? []), ...opacity.tracks],
      }),
    );
  });
  const merged = mergePaints(drafts);
  const name = scope.object(shape)?.text(Prop.name);
  return merged.length < 2 || !name ? merged : merged.map((d) => ({ ...d, name: `${name} ${d.fill ? "fill" : "stroke"}` }));
}

function blendWarning(scope: Scope, shape: number): void {
  scope.report.warn("rive-blend-mode", "Blend modes are not supported; it is drawn normally.", scope.nameOf(shape));
}

type Color = { paint: string | Gradient; tracks: DraftTrack[]; /** Slot of a gradient with an opacity of its own. */ fades?: number };

function tracksOfColor(color: Color, property: "fillColor" | "strokeColor"): DraftTrack[] {
  return color.tracks.map((track) => ({ ...track, property }));
}

function readColor(scope: Scope, paint: number): Color | undefined {
  const slot = (scope.children[paint] ?? []).find((child) => {
    const object = scope.object(child);
    return object?.type === Type.SolidColor || object?.is(Type.LinearGradient);
  });
  const object = slot === undefined ? undefined : scope.object(slot);
  if (slot === undefined || !object) return undefined;
  if (object.type === Type.SolidColor) {
    const color = scope.color(slot, Prop.solidColor, 0xff747474);
    return { paint: hex(color.base), tracks: tracks(color, "fillColor", 0, hex) };
  }
  const marks = (scope.children[slot] ?? []).filter((child) => scope.object(child)?.type === Type.GradientStop);
  if (marks.length === 0) return undefined;
  const parts = [...marks, slot];
  const moving = Array.from({ length: scope.clips }, (_, clip) => clip).some((clip) =>
    parts.some((part) =>
      [Prop.gradientStartX, Prop.gradientStartY, Prop.gradientEndX, Prop.gradientEndY, Prop.stopColor, Prop.stopPosition].some((p) => {
        const channel = scope.channel(clip, part, p);
        return channel && channel.length > 1 && channel.some((key) => key.value.some((v, i) => v !== channel[0]!.value[i]));
      }),
    ),
  );
  if (moving) scope.report.warn("rive-animated-gradient", "Gradients cannot be animated; this one stays as designed.", scope.nameOf(scope.parent(paint)));
  const at = (property: number): number => round(object.number(property, 0));
  const [x1, y1, x2, y2] = [at(Prop.gradientStartX), at(Prop.gradientStartY), at(Prop.gradientEndX), at(Prop.gradientEndY)];
  const list = stops(marks.map((mark) => ({ offset: scope.object(mark)!.number(Prop.stopPosition, 0), color: rgba(scope.object(mark)!.number(Prop.stopColor, 0xffffffff)) })));
  const radius = Math.max(0.001, round(Math.hypot(x2 - x1, y2 - y1)));
  return {
    paint:
      object.type === Type.RadialGradient
        ? { type: "radialGradient", cx: x1, cy: y1, r: radius, stops: list }
        : { type: "linearGradient", x1, y1, x2, y2, stops: list },
    tracks: [],
    fades: slot,
  };
}

/** The engine keeps a trim within the path, where Rive lets it run on around. So the start becomes part of the offset. */
function readTrim(scope: Scope, slot: number, shape: number): { stroke: Partial<Stroke>; tracks: DraftTrack[]; each: boolean } {
  const trim = scope.derive((get) => [get(slot, Prop.trimStart, 0), get(slot, Prop.trimEnd, 0), get(slot, Prop.trimOffset, 0)], { tolerance: 1e-3 });
  const inside = [trim.base, ...[...trim.channels.values()].flatMap((c) => c.map((key) => key.value))].every(([start, end]) => start! >= 0 && start! <= 1 && end! >= 0 && end! <= 1);
  const each = scope.object(slot)!.number(Prop.trimMode, 1) === 2;
  if (inside) {
    const [trimStart, trimEnd, trimOffset] = trim.base as [number, number, number];
    return { stroke: { trimStart, trimEnd, trimOffset }, tracks: [...tracks(trim, "trimStart", 0), ...tracks(trim, "trimEnd", 1), ...tracks(trim, "trimOffset", 2)], each };
  }
  const window = scope.derive(
    (get) => {
      const [a, b] = [get(slot, Prop.trimStart, 0), get(slot, Prop.trimEnd, 0)];
      return [Math.min(1, Math.abs(b - a)), Math.min(a, b) + get(slot, Prop.trimOffset, 0)];
    },
    { tolerance: 1e-3 },
  );
  scope.report.warn("rive-trim-range", "A trim that runs past the ends of its path is written with an offset instead.", scope.nameOf(shape));
  return { stroke: { trimStart: 0, trimEnd: window.base[0]!, trimOffset: window.base[1]! }, tracks: [...tracks(window, "trimEnd", 0), ...tracks(window, "trimOffset", 1)], each };
}
