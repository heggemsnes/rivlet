/** The nodes of an artboard: groups, clips, nested artboards and everything drawn, in order. */
import { type Cutout, type Draft, draft, type DraftTrack, group, type Link, nest } from "../draft.js";
import { decompose, IDENTITY, inverse, layoutOf, type Matrix, type Outline, outlineFrom, pathData, pointsOf, round, times, transformOutline, translation } from "../geometry.js";
import { type Channel, constant } from "../keyframes.js";
import type { Report } from "../report.js";
import type { ClipPath, Transform } from "../types.js";
import type { RivArtboard } from "./binary.js";
import { Prop, Type } from "./keys.js";
import { paintArtboard, paintShape, pathsOf, readPath } from "./shapes.js";
import { type Derived, type Get, Scope, stretch, tracks } from "./scope.js";

/** Makes a component of an artboard, once, and says what its timelines are called. */
export type Components = {
  use(artboard: number): { componentId: string; timelineOf(animation: number): string | undefined; rest(): string | undefined } | undefined;
};
export type Context = { artboards: readonly RivArtboard[]; components: Components; report: Report };

const DEGREES = 180 / Math.PI;
const MAX_NESTING = 8;

export function cutoutOf(board: RivArtboard, animation: number, backwards = false): Cutout {
  const source = board.animations[animation]!;
  const { from, to } = stretch(source);
  const speed = source.object.number(Prop.speed, 1);
  const loop = (["once", "loop", "pingpong"] as const)[source.object.number(Prop.loop, 0)] ?? "once";
  const name = source.object.text(Prop.animationName) || `Animation ${animation + 1}`;
  return { clip: animation, name: backwards ? `${name} backwards` : name, from, to, speed: backwards ? -speed : speed, loop };
}

export function draw(scope: Scope, context: Context, depth = 0): Draft[] {
  const { board } = scope;
  const links = new Map<number, Link[]>();
  const linksOf = (slot: number): Link[] => {
    const known = links.get(slot);
    if (known) return known;
    const made = [...clipLinks(scope, slot, false), ...soloLink(scope, slot), groupLink(scope, slot), ...clipLinks(scope, slot, true)];
    links.set(slot, made);
    return made;
  };
  const items: { chain: Link[]; content: Draft[] }[] = [];
  const background = paintArtboard(scope);
  const origin: Transform = { x: scope.offset[0], y: scope.offset[1] };
  if (background.length > 0) items.push({ chain: [{ key: "background", make: () => group({ transform: origin }) }], content: background });

  // What comes first in the file is drawn last.
  for (let slot = board.slots.length - 1; slot > 0; slot--) {
    const object = scope.object(slot);
    if (!object?.is(Type.Drawable) || object.number(Prop.drawableFlags, 0) & 1) continue;
    const content = object.type === Type.Shape ? paintShape(scope, slot) : object.is(Type.NestedArtboard) ? drawNested(scope, slot, context, depth) : [];
    if (content.length === 0) continue;
    items.push({ chain: [...clipLinks(scope, 0, true), ...scope.lineage(slot).flatMap(linksOf)], content });
  }
  return nest(items);
}

/** Position, rotation (degrees), scale and opacity of an object. */
function groupLink(scope: Scope, slot: number): Link {
  const object = scope.object(slot);
  const make = (): Draft => {
    // What this reader does not know can still have others in it.
    const name = object?.text(Prop.name);
    const made = group({ ...(name && { name }), ...(object && { sources: [object] }) });
    const top = scope.parent(slot) === 0;
    const [dx, dy] = top ? scope.offset : [0, 0];
    if (!object?.is(Type.TransformComponent)) return top ? { ...made, transform: { x: dx, y: dy } } : made;
    const x = scope.derive((get) => [scope.place(get, slot)[0] + dx], { tolerance: scope.tolerance / 2 });
    const y = scope.derive((get) => [scope.place(get, slot)[1] + dy], { tolerance: scope.tolerance / 2 });
    const rotation = scope.derive((get) => [get(slot, Prop.rotation, 0) * DEGREES], { tolerance: 0.03 });
    const scaleX = scope.derive((get) => [get(slot, Prop.scaleX, 1)], { tolerance: 5e-4 });
    const scaleY = scope.derive((get) => [get(slot, Prop.scaleY, 1)], { tolerance: 5e-4 });
    const opacity = scope.derive((get) => [get(slot, Prop.opacity, 1)], { tolerance: 2e-3 });
    return {
      ...made,
      transform: { x: x.base[0]!, y: y.base[0]!, rotation: rotation.base[0]!, scaleX: scaleX.base[0]!, scaleY: scaleY.base[0]! },
      opacity: opacity.base[0]!,
      tracks: [
        ...tracks(x, "x"), ...tracks(y, "y"), ...tracks(rotation, "rotation"), ...tracks(scaleX, "scaleX"), ...tracks(scaleY, "scaleY"),
        ...tracks(opacity, "opacity"),
      ],
    };
  };
  return { key: `object ${slot}`, make };
}

/** Of what is in a solo, only the active one is seen. */
function soloLink(scope: Scope, slot: number): Link[] {
  const parent = scope.parent(slot);
  if (scope.object(parent)?.type !== Type.Solo) return [];
  const active = scope.derive((get) => [get(parent, Prop.activeComponent, 0) === slot ? 1 : 0]);
  return [{ key: `solo ${slot}`, make: () => group({ opacity: active.base[0]!, tracks: tracks(active, "opacity") }) }];
}

// Clips

/**
 * A clip in Rive hides what is in `slot` outside of shapes that can be anywhere. In a `.rivlet.json`
 * it is in the coordinates of the node it is on. So a clip by a shape within goes inside the group,
 * and one by a shape elsewhere goes around it.
 */
function clipLinks(scope: Scope, slot: number, inside: boolean): Link[] {
  const clips = (scope.children[slot] ?? []).filter((child) => scope.object(child)?.type === Type.ClippingShape);
  return clips.flatMap((clip): Link[] => {
    const object = scope.object(clip)!;
    const source = object.id(Prop.clipSource);
    if (!object.flag(Prop.clipVisible, true) || !scope.object(source)) return [];
    const within = source === slot || scope.lineage(source).includes(slot) || slot === 0;
    if (within !== inside) return [];
    const frame = within ? slot : scope.parent(slot);
    const shapes = scope.descendants(source).filter((s) => scope.object(s)?.type === Type.Shape && pathsOf(scope, s).length > 0);
    if (shapes.length === 0) return [];
    return clipBy(scope, shapes, frame, object.number(Prop.clipFillRule, 0) === 1, scope.nameOf(slot));
  });
}

function clipBy(scope: Scope, shapes: readonly number[], frame: number, evenOdd: boolean, name: string): Link[] {
  const path = (outline: Outline): ClipPath => {
    const d = pathData(outline);
    return evenOdd ? { type: "path", d, fillRule: "evenodd" } : d;
  };
  const around = frame === 0 ? translation(...scope.offset) : IDENTITY;
  const readers = shapes.flatMap((shape) => pathsOf(scope, shape).map((slot) => readPath(scope, slot)));
  const outline = (space: number) => (get: Get): Outline => readers.map((read) => read(get, space));
  const layout = layoutOf(outline(frame)((slot, property, fallback) => scope.object(slot)?.number(property, fallback) ?? fallback));

  const placed = scope.derive((get) => pointsOf(outline(frame)(get)));
  const design = path(transformOutline(outlineFrom(layout, placed.base), around));
  if (isStill(placed, scope.tolerance * 2)) return [{ key: design, make: () => group({ clipPath: design }) }];

  // The outline may stand still in a shape that moves. Then a group moves with the clip, and
  // another inside moves its content back.
  const [shape] = shapes;
  const own = scope.derive((get) => pointsOf(outline(shape!)(get)));
  if (shapes.length === 1 && isStill(own, scope.tolerance * 2)) {
    const matrix = (get: Get): Matrix => {
      const common = scope.commonAncestor([shape!, frame]);
      const back = inverse(scope.upTo(get, frame, common)) ?? IDENTITY;
      return times(around, times(back, scope.upTo(get, shape!, common)));
    };
    const [there, back] = [movement(scope, matrix), movement(scope, (get) => inverse(matrix(get)))];
    if (there && back) {
      const clipPath = path(outlineFrom(layout, own.base));
      return [
        { key: `clip ${shape} ${frame}`, make: () => group({ ...there, clipPath }) },
        { key: `back ${shape} ${frame}`, make: () => group(back) },
      ];
    }
  }
  scope.report.warn("rive-animated-clip", "The shape that clips this changes over time, which a clip cannot do; it stays as designed.", name);
  return [{ key: design, make: () => group({ clipPath: design }) }];
}

function isStill({ base, channels }: Derived, tolerance: number): boolean {
  return [...channels.values()].every((channel) => channel.every((key) => key.value.every((v, i) => Math.abs(v - base[i]!) <= tolerance)));
}

/** A matrix as the transform of a group. Undefined when it leans, which cannot be animated, or is flat. */
function movement(scope: Scope, matrix: (get: Get) => Matrix | undefined): { transform: Transform; tracks: DraftTrack[] } | undefined {
  let possible = true;
  const parts = scope.derive(
    (get) => {
      const m = matrix(get);
      if (!m) possible = false;
      const { x, y, rotation, skewX, scaleX, scaleY } = decompose(m ?? IDENTITY);
      if (Math.abs(skewX) > 0.3 || Math.abs(scaleX) > 500 || Math.abs(scaleY) > 500) possible = false;
      // Everything to about the same size, for one tolerance to fit.
      return [x, y, rotation, scaleX * 100, scaleY * 100];
    },
    { angles: [2], tolerance: scope.tolerance / 2 },
  );
  if (!possible) return undefined;
  const [x, y, rotation, scaleX, scaleY] = parts.base as [number, number, number, number, number];
  const percent = (track: DraftTrack): DraftTrack => ({ ...track, channel: track.channel.map((key) => ({ ...key, value: [key.value[0]! / 100] })) });
  return {
    transform: { x, y, rotation, scaleX: scaleX / 100, scaleY: scaleY / 100 },
    tracks: [
      ...tracks(parts, "x", 0), ...tracks(parts, "y", 1), ...tracks(parts, "rotation", 2),
      ...tracks(parts, "scaleX", 3).map(percent), ...tracks(parts, "scaleY", 4).map(percent),
    ],
  };
}

// Artboards in artboards

function drawNested(scope: Scope, slot: number, context: Context, depth: number): Draft[] {
  const object = scope.object(slot)!;
  const index = object.id(Prop.nestedArtboard);
  const board = context.artboards[index];
  const name = scope.nameOf(slot);
  if (!board) {
    context.report.warn("rive-nested-missing", "The artboard that is nested here is not in the file.", name);
    return [];
  }
  if (depth >= MAX_NESTING) {
    context.report.warn("rive-nested-depth", "Artboards nested this deep are left out.", name);
    return [];
  }
  const players = (scope.children[slot] ?? []).filter((child) => scope.object(child)?.is(Type.NestedAnimation));
  const cropped = (origin: readonly [number, number]): { clipPath?: ClipPath } => {
    if (!board.object.flag(Prop.clip, false)) return {};
    const [w, h] = [board.object.number(Prop.width, 0), board.object.number(Prop.height, 0)];
    return { clipPath: `M${round(-origin[0] * w)} ${round(-origin[1] * h)}h${round(w)}v${round(h)}h${round(-w)}Z` };
  };
  const crop = cropped([board.object.number(Prop.originX, 0), board.object.number(Prop.originY, 0)]);

  const remaps = players.filter((p) => scope.object(p)?.type === Type.NestedRemapAnimation);
  if (remaps.length > 0) {
    // Its time is a property that the outer animations move, so its keyframes are written into them.
    const valuesOf = (clip: number, at: number, property: number, fallback: number): number[] =>
      (scope.channel(clip, at, property) ?? constant([scope.object(at)!.number(property, fallback)])).map((key) => key.value[0]!);
    const clocks = Array.from({ length: scope.clips }, (_, clip) =>
      remaps.flatMap((player) => {
        // Not mixed in, or paused: the nested artboard is as designed.
        const mix = valuesOf(clip, player, Prop.nestedMix, 1);
        if (mix.every((v) => v === 0) || valuesOf(clip, slot, Prop.nestedPaused, 0).every((v) => v === 1)) return [];
        if (mix.some((v) => v !== 1)) context.report.warn("rive-nested-mix", "A nested animation is always mixed in completely.", name);
        const animation = scope.object(player)!.id(Prop.nestedAnimation);
        const source = board.animations[animation];
        if (!source) return [];
        const { from, to } = stretch(source);
        const time = scope.channel(clip, player, Prop.nestedTime) ?? constant([scope.object(player)!.number(Prop.nestedTime, 0)]);
        const clock: Channel = time.map((key) => ({ ...key, value: [from + (to - from) * key.value[0]!] }));
        return [{ animation, clock }];
      }),
    );
    const inner = new Scope(board, context.report, [0, 0], clocks);
    return [group({ ...crop, children: draw(inner, context, depth + 1) })];
  }

  const component = context.components.use(index);
  if (!component) return [];
  const [player] = players;
  const nested = player === undefined ? undefined : scope.object(player);
  if (players.length > 1) context.report.warn("rive-nested-animations", "Only the first of the animations that play in this nested artboard is used.", name);
  let timelineId = component.rest();
  let speed = 0;
  if (nested?.type === Type.NestedSimpleAnimation) {
    timelineId = component.timelineOf(nested.id(Prop.nestedAnimation)) ?? timelineId;
    speed = nested.flag(Prop.nestedPlaying, false) ? nested.number(Prop.nestedSpeed, 1) * object.number(Prop.nestedArtboardSpeed, 1) : 0;
  } else if (nested?.type === Type.NestedStateMachine) {
    const first = firstAnimation(board, nested.id(Prop.nestedAnimation));
    context.report.warn("rive-nested-state-machine", "A nested artboard cannot have a state machine of its own; it plays the first state's animation.", name);
    timelineId = component.timelineOf(first) ?? timelineId;
    speed = 1;
  }
  return [
    draft({ type: "instance", componentId: component.componentId, ...(timelineId !== undefined && { timelineId }), ...(speed !== 1 && { speed: Math.abs(round(speed, 4)) }) }, crop),
  ];
}

/** The animation that a state machine starts with. */
function firstAnimation(board: RivArtboard, machine: number): number {
  const layer = board.machines[machine]?.layers[0];
  const entry = layer?.states.find((s) => s.object?.type === Type.EntryState);
  const to = entry?.transitions[0]?.object.id(Prop.stateTo) ?? -1;
  return layer?.states[to]?.object?.id(Prop.stateAnimation) ?? -1;
}


