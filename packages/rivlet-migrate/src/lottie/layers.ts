/** Layers: who moves with whom, when they are seen, masks, mattes, and compositions inside others. */
import { type Draft, draft, group, type Link, nest } from "../draft.js";
import { contour, type Contour, isIdentity, layoutOf, type Outline, outlineFrom, pointsOf, reverseContour, transformOutline, winding } from "../geometry.js";
import { type Channel, constant, cut, type Key, retime, sample, varies } from "../keyframes.js";
import type { ClipPath } from "../types.js";
import { type Area, clipLinks } from "./clips.js";
import { type Layer, type Lottie, type Mask, plain } from "./format.js";
import { FINE, initial, mapped, Scene } from "./scene.js";
import { type Piece, ShapeList } from "./shapes.js";
import { inverses, isStill, matrixAtStart, type Moves, placements, readMoves } from "./transform.js";
import { insideClock, remappedClock } from "./values.js";

/** A composition that is used inside others becomes a component, when its clock is a steady one. */
export type Components = {
  /** `window` is what of the composition the component shows, in frames; its clock starts there. */
  use(refId: string, name: string, size: Size, window: readonly [number, number], draw: (scene: Scene) => Draft[]): { componentId: string; timelineId: string };
};
export type Size = { w: number; h: number };
export type Context = {
  lottie: Lottie;
  components: Components | undefined;
  /** The compositions that this one is in. */
  trail: readonly string[];
};

const KIND = { precomp: 0, solid: 1, image: 2, null: 3, shape: 4, text: 5, audio: 6, camera: 13 } as const;
/** The engine takes 8 components inside each other. Beyond that the layers are written out in place. */
const MAX_COMPONENTS = 7;
const MAX_NESTING = 24;
/** Less than this many frames is the same moment. */
const INSTANT = 0.01;

export function drawLayers(scene: Scene, layers: readonly Layer[], context: Context): Draft[] {
  return new LayerList(scene, layers.filter((layer) => typeof layer === "object" && layer !== null), context).draw();
}

class LayerList {
  private readonly links = new Map<Layer, Link[]>();
  private readonly moved = new Map<Layer, Moves>();
  private readonly mattes = new Map<string, Link[]>();

  constructor(
    private readonly scene: Scene,
    private readonly layers: readonly Layer[],
    private readonly context: Context,
  ) {}

  draw(): Draft[] {
    const { scene, layers } = this;
    const items: { chain: Link[]; content: Draft[] }[] = [];
    // What comes first in the file is on top.
    for (let i = layers.length - 1; i >= 0; i--) {
      const layer = layers[i]!;
      if (layer.hd || layer.td) continue;
      const [begin, end] = this.timesOf(layer);
      if (begin >= scene.clock.window[1] || end <= scene.clock.window[0] || end - begin <= INSTANT) continue;
      const content = this.contentOf(layer);
      if (content.length === 0) continue;
      this.warnAbout(layer);
      const lineage = this.lineage(layer);
      const matte = this.matteOf(layer, i);
      const chain = matte
        ? [...matte.common.flatMap((l) => this.place(l)), ...matte.links, ...lineage.slice(matte.common.length).flatMap((l) => this.place(l))]
        : lineage.flatMap((l) => this.place(l));
      items.push({ chain: [...chain, ...this.masksOf(layer)], content: [this.shown(layer, content)] });
    }
    return nest(items);
  }

  private at(layer: Layer): string {
    return `layer "${layer.nm ?? layer.ind ?? "?"}"`;
  }
  private timesOf(layer: Layer): [number, number] {
    return [layer.ip ?? -Infinity, layer.op ?? Infinity];
  }

  /** The layer after everything that it moves with, the outermost first. */
  private lineage(layer: Layer): Layer[] {
    const line = [layer];
    for (let parent = layer.parent; parent !== undefined; parent = line[0]!.parent) {
      const found = this.layers.find((l) => l.ind === parent);
      if (!found || line.includes(found)) break;
      line.unshift(found);
    }
    return line;
  }

  private moves(layer: Layer): Moves {
    const known = this.moved.get(layer);
    if (known) return known;
    const made = readMoves(this.scene, layer.ks, `${this.at(layer)} > ks`);
    this.moved.set(layer, made);
    return made;
  }

  /** The groups that put a layer in place. The layers that move with it can share them. */
  private place(layer: Layer): Link[] {
    const known = this.links.get(layer);
    if (known) return known;
    const parts = placements(this.scene, this.moves(layer));
    const made = parts.map((part, i): Link => ({ key: `place ${this.layers.indexOf(layer)} ${i}`, make: () => group({ ...part, ...(i === 0 && { name: layer.nm, titled: Boolean(layer.nm) }) }) }));
    this.links.set(layer, made);
    return made;
  }

  /** The opacity of a layer, which its children do not get. */
  private opacityOf(layer: Layer): Channel {
    return mapped(this.scene.reader.number(layer.ks?.o, 100, `${this.at(layer)} > ks.o`), (v) => v / 100);
  }

  /** With the opacity of the layer, and hidden outside of its time. */
  private shown(layer: Layer, children: Draft[]): Draft {
    const { scene } = this;
    const fade = (channel: Channel, inner: Draft[]): Draft => {
      const opacity = scene.toMs(channel, FINE.opacity);
      return group({ name: layer.nm, opacity: initial(opacity), tracks: scene.track("opacity", opacity), children: inner });
    };
    const [opacity, times] = [this.opacityOf(layer), this.timesOf(layer)];
    const together = within(opacity, times, scene.clock.window);
    return together ? fade(together, children) : fade(within(constant([1]), times, scene.clock.window)!, [fade(opacity, children)]);
  }

  private warnAbout(layer: Layer): void {
    const { report } = this.scene;
    const at = this.at(layer);
    const { ks } = layer;
    if (layer.ddd === 1 || ks?.rx || ks?.ry) report.warn("lottie-3d", "3D layers are not supported; only what happens in the plane is kept.", at);
    if (layer.ao === 1) report.warn("lottie-auto-orient", "Turning along the path is not supported.", at);
    if (layer.bm) report.warn("lottie-blend-mode", "Blend modes are not supported; it is drawn normally.", at);
    const effects = (layer.ef ?? []).filter((effect) => effect.en !== 0).map((effect) => effect.nm ?? effect.mn ?? `type ${effect.ty}`);
    if (effects.length > 0) report.warn("lottie-effect", `Effects are not supported: ${effects.join(", ")}.`, at);
    if (Array.isArray(layer.sy) && layer.sy.length > 0) report.warn("lottie-layer-style", "Layer styles, such as shadows and glows, are not supported.", at);
  }

  private contentOf(layer: Layer): Draft[] {
    const { report } = this.scene;
    const at = this.at(layer);
    switch (layer.ty) {
      case KIND.shape:
        return new ShapeList(this.scene, layer.shapes ?? [], at).draw();
      case KIND.solid: {
        const [w, h] = [layer.sw ?? 0, layer.sh ?? 0];
        return w > 0 && h > 0 ? [draft({ type: "rect", x: 0, y: 0, w, h }, { fill: solidColor(layer.sc) })] : [];
      }
      case KIND.precomp:
        return this.precomp(layer);
      case KIND.image:
        report.warn("lottie-image", "Images are not supported; the layer is left out.", at);
        return [];
      case KIND.text:
        report.warn("lottie-text", "Text is not supported. Convert it to shapes before exporting.", at);
        return [];
      case KIND.audio:
        report.warn("lottie-audio", "Audio is not supported.", at);
        return [];
      case KIND.camera:
        report.warn("lottie-3d", "Cameras are not supported.", at);
        return [];
      case KIND.null:
        return [];
      default:
        report.warn("lottie-layer-type", `Layers of type ${layer.ty} are not supported.`, at);
        return [];
    }
  }

  // Compositions

  private precomp(layer: Layer): Draft[] {
    const { scene } = this;
    const { lottie, components, trail } = this.context;
    const at = this.at(layer);
    const asset = lottie.assets?.find((a) => a.id === layer.refId);
    if (!asset?.layers || layer.refId === undefined) {
      scene.report.warn("lottie-missing-asset", `The composition "${layer.refId}" is not in the file.`, at);
      return [];
    }
    if (trail.includes(layer.refId) || trail.length >= MAX_NESTING) {
      scene.report.warn("lottie-recursion", "A composition inside itself, or too deep inside others, is left out.", at);
      return [];
    }
    const size = { w: plain(layer.w) ?? plain(asset.w) ?? lottie.w, h: plain(layer.h) ?? plain(asset.h) ?? lottie.h };
    const inner: Context = { ...this.context, trail: [...trail, layer.refId] };
    // The clock of a component is that of the document, so nothing in what is written in place can be one.
    const inPlace: Context = { ...inner, components: undefined };
    const whole = size.w === lottie.w && size.h === lottie.h && this.lineage(layer).every((l) => isStill(this.moves(l)) && isIdentity(matrixAtStart(this.moves(l))));
    const crop: { clipPath?: ClipPath } = whole || size.w <= 0 || size.h <= 0 ? {} : { clipPath: `M0 0H${size.w}V${size.h}H0Z` };

    const [w0, w1] = scene.clock.window;
    if (layer.tm) {
      const frames = scene.toMs(mapped(scene.reader.number(layer.tm, 0, `${at} > tm`), (v) => v * lottie.fr), 0.02);
      return [group({ ...crop, children: drawLayers(new Scene(scene.reader, remappedClock(frames), scene.clip), asset.layers, inPlace) })];
    }
    if ((layer.sr ?? 1) <= 0) scene.report.warn("lottie-stretch", "A layer that is stretched backwards plays forwards.", at);
    const [start, stretch] = [layer.st ?? 0, Math.abs(layer.sr ?? 1) || 1];
    const inside = (t: number): number => (t - start) / stretch;
    const [ip, op] = this.timesOf(layer);
    const seen = [inside(Math.max(ip, w0)), inside(Math.min(op, w1))] as const;
    if (!components || trail.length >= MAX_COMPONENTS) {
      return [group({ ...crop, children: drawLayers(new Scene(scene.reader, insideClock(scene.clock, seen, start, stretch), scene.clip), asset.layers, inPlace) })];
    }
    // The component goes around in step with what it is in. When what is seen of it does not fit in
    // one round from its first frame, its clock starts where the outer one does.
    const length = (w1 - w0) / stretch;
    const fits = seen[0] >= -INSTANT && seen[1] <= length + INSTANT;
    const from = fits ? 0 : inside(w0);
    const { layers } = asset;
    const { componentId, timelineId } = components.use(layer.refId, asset.nm ?? layer.nm ?? layer.refId, size, [from, from + length], (own) => drawLayers(own, layers, inner));
    const timeOffsetMs = Math.round(((inside(w0) - from) * 1e6) / lottie.fr) / 1000;
    return [
      draft({ type: "instance", componentId, timelineId, ...(timeOffsetMs !== 0 && { timeOffsetMs }), ...(stretch !== 1 && { speed: Math.round(1e6 / stretch) / 1e6 }) }, crop),
    ];
  }

  // Masks

  private masksOf(layer: Layer): Link[] {
    const { scene } = this;
    const { report } = scene;
    const at = this.at(layer);
    const added: Area[] = [];
    const cuts: Area[] = [];
    const fades: Link[] = [];
    const masks = (layer.masksProperties ?? []).filter((mask) => mask.mode !== "n");
    masks.forEach((mask, i) => {
      const mode = mask.mode ?? "a";
      const path = `${at} > mask ${mask.nm ?? i + 1}`;
      const read = scene.outline(mask.pt, path);
      if (!read) return;
      const outside = (mode === "s") !== (mask.inv === true);
      const opacity = mapped(scene.number(mask.o, 100, `${path}.o`, FINE.opacity * 100), (v) => v / 100);
      if (varies(opacity) || initial(opacity) !== 1) {
        // On its own, a mask that lets part of the light through is as a layer that does so.
        if (masks.length === 1 && !outside) fades.push({ key: `mask ${this.layers.indexOf(layer)} fade`, make: () => group({ opacity: initial(opacity), tracks: scene.track("opacity", opacity) }) });
        else report.warn("lottie-mask", "The opacity of a mask is only used when it is the only one, and not inverted.", path);
      }
      if (scene.numbers(mask.f, [0, 0], `${path}.f`).some((c) => c.some((key) => key.value[0] !== 0))) report.warn("lottie-mask", "The edge of a mask cannot be soft.", path);
      const area: Area = { points: this.expanded(mask, read.channel, path), layout: read.layout, rule: "nonzero", outside };
      // At full opacity, lighten is what either covers and darken what both do.
      if (["a", "l", "f"].includes(mode) && !outside) {
        if (cuts.length > 0) report.warn("lottie-mask", "A mask that adds after others have taken away is counted before them.", path);
        added.push(area);
      } else {
        if (!["a", "s", "i", "d", "l"].includes(mode)) report.warn("lottie-mask", `The mask mode "${mode}" is not supported; the mask is intersected.`, path);
        cuts.push(area);
      }
    });
    const differ = masks.filter((mask) => mask.mode === "f").length;
    if (differ > 0 && differ < added.length) report.warn("lottie-mask", "Masks that take the difference are only supported when all of them do.", at);
    const areas = [...(added.length > 0 ? [this.together(added, differ > 0 && differ === added.length)] : []), ...cuts];
    return [...fades, ...areas.flatMap((area, i) => clipLinks(scene, area, `mask ${this.layers.indexOf(layer)} ${i}`, "lottie-animated-mask", at))];
  }

  /**
   * The outline of a mask, made larger by its expansion. That is done by scaling it, which is right
   * for circles and upright boxes, and close for much else.
   */
  private expanded(mask: Mask, points: Channel, path: string): Channel {
    const { scene } = this;
    const by = scene.number(mask.x, 0, `${path}.x`);
    if (!varies(by) && initial(by) === 0) return points;
    scene.report.warn("lottie-mask-expansion", "The expansion of a mask is made by scaling its outline, which is only exact for circles and boxes.", path);
    return scene.fuse([points, by], (value, [more]) => {
      const sides = [0, 1].map((side) => {
        const own = value.filter((_, i) => i % 2 === side);
        const [low, high] = [Math.min(...own), Math.max(...own)];
        return { middle: (low + high) / 2, scale: high - low < 1e-6 ? 1 : Math.max(0, 1 + (2 * more!) / (high - low)) };
      });
      return value.map((v, i) => sides[i % 2]!.middle + (v - sides[i % 2]!.middle) * sides[i % 2]!.scale);
    });
  }

  /** What any of the masks covers, or with `holes`, what an odd number of them does. */
  private together(areas: readonly Area[], holes: boolean): Area {
    const [first] = areas;
    if (areas.length === 1) return first!;
    // All go the same way around, for one not to cut a hole in another.
    const back = areas.map(({ points, layout }) => outlineFrom(layout, points[0]!.value).map((c) => winding(c) < 0));
    const turned = (outline: Outline, i: number): Outline => outline.map((c, k): Contour => (back[i]![k] ? reverseContour(c) : c));
    const points = this.scene.fuse(areas.map((a) => a.points), (...all) => all.flatMap((v, i) => pointsOf(turned(outlineFrom(areas[i]!.layout, v), i))));
    return { points, layout: areas.flatMap((a) => a.layout), rule: holes ? "evenodd" : "nonzero", outside: false };
  }

  // Mattes

  /** The groups that keep a layer inside another one, and the layers that both are in. */
  private matteOf(layer: Layer, index: number): { common: Layer[]; links: Link[] } | undefined {
    if (!layer.tt) return undefined;
    const { report } = this.scene;
    const at = this.at(layer);
    const source = layer.tp !== undefined ? this.layers.find((l) => l.ind === layer.tp) : this.layers[index - 1];
    const silhouette = source && this.silhouette(source, at);
    if (!source || !silhouette) return undefined;
    if (layer.tt > 2) report.warn("lottie-luma-matte", "A luma matte is used as an alpha matte: its colours do not count.", at);
    const inverted = layer.tt === 2 || layer.tt === 4;
    if (source.masksProperties?.length || source.tt) report.warn("lottie-matte", "The masks and mattes of a layer that is itself a matte are not used.", this.at(source));

    const [own, other] = [this.lineage(layer), this.lineage(source)];
    let shared = 0;
    // The matte moves for itself, so it is never one of the shared ones.
    while (shared < other.length - 1 && shared < own.length - 1 && own[shared] === other[shared]) shared++;
    const key = `matte ${this.layers.indexOf(source)} ${inverted} ${shared}`;
    const known = this.mattes.get(key);
    const links = known ?? this.matteLinks(source, silhouette, other.slice(shared), inverted, key);
    this.mattes.set(key, links);
    return { common: own.slice(0, shared), links };
  }

  private matteLinks(source: Layer, { pieces, opacity }: Silhouette, line: readonly Layer[], inverted: boolean, key: string): Link[] {
    const { scene } = this;
    const at = this.at(source);
    const points = scene.fuse(pieces.map((p) => p.points), (...all) => all.flat());
    const area: Area = { points, layout: pieces.flatMap((p) => p.layout), rule: pieces.some((p) => p.holes) ? "evenodd" : "nonzero", outside: inverted };
    // How much of the matte is seen is how much is seen through it.
    const seen = inverted ? undefined : this.shown(source, []);
    if (inverted && (varies(this.opacityOf(source)) || initial(this.opacityOf(source)) !== 1)) scene.report.warn("lottie-matte", "The opacity of an inverted matte is not used.", at);
    const fade: Link[] = [];
    if (seen && (seen.opacity !== 1 || seen.tracks.length > 0)) fade.push({ key: `${key} fade`, make: () => ({ ...seen, name: undefined }) });
    if (opacity && (varies(opacity) || initial(opacity) !== 1)) {
      if (inverted) scene.report.warn("lottie-matte", "The opacity of an inverted matte is not used.", at);
      else fade.push({ key: `${key} fill`, make: () => group({ opacity: initial(opacity), tracks: scene.track("opacity", opacity) }) });
    }
    const chain = line.map((l) => this.moves(l));
    const code = "lottie-animated-matte";
    if (chain.every(isStill)) {
      const still = (value: readonly number[]): number[] => pointsOf(chain.reduceRight<Outline>((outline, m) => transformOutline(outline, matrixAtStart(m)), outlineFrom(area.layout, value)));
      return [...fade, ...clipLinks(scene, { ...area, points: points.map((k): Key => ({ ...k, value: still(k.value) })) }, key, code, at)];
    }
    // The matte moves: its groups take the clip along, and more groups inside move everything back.
    const steps = (kind: string, parts: readonly ReturnType<typeof placements>[number][]): Link[] => parts.map((part, i) => ({ key: `${key} ${kind} ${i}`, make: () => group(part) }));
    return [
      ...fade,
      ...steps("there", chain.flatMap((m) => placements(scene, m))),
      ...clipLinks(scene, area, key, code, at),
      ...steps("back", [...chain].reverse().flatMap((m) => inverses(scene, m))),
    ];
  }

  /** The outlines of what a layer paints, in its own coordinates. */
  private silhouette(source: Layer, at: string): Silhouette | undefined {
    const { report } = this.scene;
    if (source.ty === KIND.solid) {
      const [w, h] = [source.sw ?? 0, source.sh ?? 0];
      const box = contour([{ at: [0, 0] }, { at: [w, 0] }, { at: [w, h] }, { at: [0, h] }], true);
      return { pieces: [{ points: constant(box.points), layout: layoutOf([box]), trims: [], holes: false }] };
    }
    const list = source.ty === KIND.shape ? new ShapeList(this.scene, source.shapes ?? [], this.at(source)) : undefined;
    const pieces = list?.fills ? list.pieces.map((p) => p.piece) : [];
    if (list && pieces.length > 0) {
      const opacity = list.fillOpacity;
      if (opacity === "different") report.warn("lottie-matte", "The fills of a matte have different opacities, which are not used.", this.at(source));
      return { pieces, ...(opacity !== "different" && { opacity }) };
    }
    report.warn("lottie-matte", "Only filled shapes and solids can be mattes; this layer is shown without its matte.", at);
    return undefined;
  }
}

/** What a matte covers, and how much of the light its fill lets through. */
type Silhouette = { pieces: readonly Piece[]; opacity?: Channel | undefined };

const solidColor = (color: string | undefined): string => (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(color ?? "") ? color!.toLowerCase() : "#000000");

/** `channel` with 0 before `begin` and from `end` on. Undefined when that would cut an ease in two. */
function within(channel: Channel, [begin, end]: readonly [number, number], window: readonly [number, number]): Channel | undefined {
  const [late, early] = [begin > window[0] + INSTANT, end < window[1] - INSTANT];
  if (!late && !early) return channel;
  const from = late ? begin : window[0];
  const own = varies(channel) ? retime(cut(channel, from, early ? end : window[1]), (t) => t + from) : [{ t: from, value: sample(channel, from), ease: "hold" as const }];
  const kept = early ? own.filter((key) => key.t < end - INSTANT) : own;
  const [last, next] = [kept.at(-1), own[kept.length]];
  if (!last) return constant([0]);
  if (early && next && last.ease !== "hold" && last.value[0] !== next.value[0]) return undefined;
  return [
    ...(late ? [{ t: window[0], value: [0], ease: "hold" as const }] : []),
    ...kept.slice(0, -1),
    early || !next ? { ...last, ease: "hold" } : last,
    ...(early ? [{ t: end, value: [0], ease: "linear" as const }] : []),
  ];
}
