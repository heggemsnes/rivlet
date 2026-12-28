/**
 * One artboard and everything that moves in it. An artboard that another one plays with a remapped
 * time gets a scope inside the other's, where its keyframes are seen through that time.
 */
import { compose, IDENTITY, type Matrix, times } from "../geometry.js";
import { bezier, type Channel, constant, flatten, fuse, type FuseOptions, type Key, through } from "../keyframes.js";
import type { DraftTrack } from "../draft.js";
import type { Report } from "../report.js";
import type { Property } from "../types.js";
import type { RivAnimation, RivArtboard, RivKeyedProperty, RivObject } from "./binary.js";
import { Prop, Type } from "./keys.js";

/** Reads a property of the object in a slot, at some moment. */
export type Get = (slot: number, property: number, fallback: number) => number;
export type Derived = { base: readonly number[]; channels: Map<number, Channel> };

export function rgba(argb: number): number[] {
  return [(argb >>> 16) & 255, (argb >>> 8) & 255, argb & 255, (argb >>> 24) & 255].map((v) => v / 255);
}

/** Where an animation begins and ends, in milliseconds. */
export function stretch({ object }: RivAnimation): { from: number; to: number } {
  const frame = 1000 / (object.number(Prop.fps, 60) || 60);
  const area = object.flag(Prop.enableWorkArea, false);
  const from = area ? object.id(Prop.workStart) : 0;
  const to = area ? object.id(Prop.workEnd) : object.number(Prop.duration, 60);
  return { from: Math.max(0, from) * frame, to: Math.max(from + 1, to) * frame };
}

export class Scope {
  /** How much the units of the drawing may be off: a fifth of a pixel in a drawing of 1000. */
  readonly tolerance: number;
  readonly children: number[][];
  private readonly keyed: Map<string, Channel>[];

  constructor(
    readonly board: RivArtboard,
    readonly report: Report,
    /** Where the artboard's own zero is in the drawing. */
    readonly offset: readonly [number, number],
    /** For an artboard inside another: the times of its animations in each of the outer one's clips. */
    clocks?: readonly (readonly { animation: number; clock: Channel }[])[],
  ) {
    const size = Math.max(board.object.number(Prop.width, 0), board.object.number(Prop.height, 0)) || 500;
    this.tolerance = size * 2e-4;
    this.children = board.slots.map(() => []);
    board.slots.forEach((object, slot) => {
      const parent = object && slot > 0 ? this.parent(slot) : -1;
      if (parent >= 0 && parent !== slot) this.children[parent]?.push(slot);
    });
    const own = board.animations.map((animation) => this.read(animation));
    this.keyed = clocks
      ? clocks.map((playing) => {
          const seen = new Map<string, Channel>();
          for (const { animation, clock } of playing) {
            for (const [key, channel] of own[animation] ?? []) seen.set(key, through(channel, clock, { tolerance: this.toleranceOf(Number(key.split(":")[1])) }));
          }
          return seen;
        })
      : own;
  }

  get clips(): number {
    return this.keyed.length;
  }
  object(slot: number): RivObject | undefined {
    return this.board.slots[slot] ?? undefined;
  }
  parent(slot: number): number {
    return this.object(slot)?.id(Prop.parentId, 0) ?? -1;
  }
  /** From right below the artboard down to the slot itself. Safe for files with rings in them. */
  lineage(slot: number): number[] {
    const line: number[] = [];
    for (let at = slot; at > 0 && !line.includes(at); at = this.parent(at)) line.unshift(at);
    return line;
  }
  descendants(slot: number, seen = new Set<number>()): number[] {
    if (seen.has(slot)) return [];
    seen.add(slot);
    return [slot, ...(this.children[slot] ?? []).flatMap((child) => this.descendants(child, seen))];
  }
  nameOf(slot: number): string {
    const object = this.object(slot);
    return object?.text(Prop.name) || (object?.typeName ?? `object ${slot}`);
  }
  channel(clip: number, slot: number, property: number): Channel | undefined {
    return this.keyed[clip]?.get(`${slot}:${property}`);
  }

  private read({ object: animation, keyed }: RivAnimation): Map<string, Channel> {
    const out = new Map<string, Channel>();
    const frame = 1000 / (animation.number(Prop.fps, 60) || 60);
    for (const { objectId, properties } of keyed) {
      for (const property of properties) {
        const channel = this.readKeys(property, frame);
        if (channel) out.set(`${objectId}:${property.property}`, channel);
      }
    }
    return out;
  }

  toleranceOf(property: number): number {
    const fine: number[] = [Prop.rotation, Prop.scaleX, Prop.scaleY, Prop.opacity, Prop.inRotation, Prop.outRotation, Prop.mirroredRotation, Prop.asymmetricRotation, Prop.solidColor, Prop.trimStart, Prop.trimEnd, Prop.trimOffset];
    return fine.includes(property) ? 5e-4 : this.tolerance / 2;
  }

  private readKeys({ property, frames }: RivKeyedProperty, frame: number): Channel | undefined {
    const values = frames.flatMap((key): Key[] => {
      const value = valueOf(key);
      return value ? [{ t: key.number(Prop.frame, 0) * frame, value, ease: "hold" }] : [];
    });
    if (values.length === 0) return undefined;
    if (values.length !== frames.length) return constant(values[0]!.value);
    const out: Key[] = [];
    values.forEach((from, i) => {
      const to = values[i + 1];
      const key = frames[i]!;
      const type = key.number(Prop.interpolationType, 0);
      if (!to || to.t <= from.t) {
        if (!to) out.push({ ...from, ease: "linear" });
      } else if (type === 0) out.push(from);
      else out.push(...this.eased(key.id(Prop.interpolatorId), from, to, this.toleranceOf(property)));
    });
    return out;
  }

  private eased(interpolator: number, from: Key, to: Key, tolerance: number): Key[] {
    const object = interpolator >= 0 ? this.object(interpolator) : undefined;
    if (!object) return [{ ...from, ease: "linear" }];
    const [x1, y1, x2, y2] = [object.number(Prop.easeX1, 0.42), object.number(Prop.easeY1, 0), object.number(Prop.easeX2, 0.58), object.number(Prop.easeY2, 1)];
    if (object.type === Type.CubicEaseInterpolator) return [{ ...from, ease: bezier(x1, y1, x2, y2) }];
    if (object.type === Type.CubicValueInterpolator && from.value.length === 1) {
      // Its control points are values, not parts of the way.
      const [a, b] = [from.value[0]!, to.value[0]!];
      const way = b - a;
      if (Math.abs(way) > 1e-6) return [{ ...from, ease: bezier(x1, (y1 - a) / way, x2, (y2 - a) / way) }];
      return fuse(
        [[{ t: from.t, value: [0, a], ease: bezier(x1, 1 / 3, x2, 2 / 3) }, { t: to.t, value: [1, a], ease: "linear" }]],
        ([v]) => {
          const s = v![0]!;
          return [a + 3 * (1 - s) ** 2 * s * (y1 - a) + 3 * (1 - s) * s * s * (y2 - a)];
        },
        { tolerance },
      ).slice(0, -1);
    }
    if (object.type === Type.ElasticInterpolator) return flatten(from, to, elastic(object), tolerance);
    this.report.warn("rive-interpolator", `The easing ${object.typeName} is not supported; the movement is even instead.`);
    return [{ ...from, ease: "linear" }];
  }

  /**
   * Something that follows from other properties: once for the design, and as a channel for every clip
   * that moves any of the properties that `compute` reads.
   */
  derive(compute: (get: Get) => readonly number[], options: Partial<FuseOptions> = {}): Derived {
    const read = new Map<string, { slot: number; property: number; value: number }>();
    const design: Get = (slot, property, fallback) => {
      const value = this.object(slot)?.number(property, fallback) ?? fallback;
      read.set(`${slot}:${property}`, { slot, property, value });
      return value;
    };
    const base = compute(design);
    const channels = new Map<number, Channel>();
    const inputs = [...read.values()];
    for (let clip = 0; clip < this.clips; clip++) {
      const sources = inputs.flatMap((input) => {
        const channel = this.channel(clip, input.slot, input.property);
        return channel ? [{ key: `${input.slot}:${input.property}`, channel }] : [];
      });
      if (sources.length === 0) continue;
      const channel = fuse(
        sources.map((s) => s.channel),
        (values) => {
          const now = new Map(sources.map((s, i) => [s.key, values[i]![0]!]));
          return compute((slot, property, fallback) => now.get(`${slot}:${property}`) ?? this.object(slot)?.number(property, fallback) ?? fallback);
        },
        { tolerance: this.tolerance, ...options },
      );
      channels.set(clip, channel);
    }
    return { base, channels };
  }

  /** A colour, as four numbers. */
  color(slot: number, property: number, fallback: number): Derived {
    const channels = new Map<number, Channel>();
    for (let clip = 0; clip < this.clips; clip++) {
      const channel = this.channel(clip, slot, property);
      if (channel) channels.set(clip, channel);
    }
    return { base: rgba(this.object(slot)?.number(property, fallback) ?? fallback), channels };
  }

  /** The object's own transform. */
  local(get: Get, slot: number): Matrix {
    const object = this.object(slot);
    if (!object?.is(Type.TransformComponent)) return IDENTITY;
    const [x, y] = this.place(get, slot);
    return compose(x, y, get(slot, Prop.rotation, 0), get(slot, Prop.scaleX, 1), get(slot, Prop.scaleY, 1));
  }

  place(get: Get, slot: number): [number, number] {
    const object = this.object(slot);
    if (object?.type === Type.RootBone) return [get(slot, Prop.rootBoneX, 0), get(slot, Prop.rootBoneY, 0)];
    // Every other bone starts at the tip of the one before it.
    if (object?.type === Type.Bone) return [get(this.parent(slot), Prop.boneLength, 0), 0];
    return [get(slot, Prop.x, 0), get(slot, Prop.y, 0)];
  }

  /** From the slot's own coordinates to those of `ancestor`. The artboard is 0. */
  upTo(get: Get, slot: number, ancestor: number): Matrix {
    let m = IDENTITY;
    for (const at of this.lineage(slot).reverse()) {
      if (at === ancestor) return m;
      m = times(this.local(get, at), m);
    }
    return m;
  }

  commonAncestor(slots: readonly number[]): number {
    const lines = slots.map((slot) => [0, ...this.lineage(slot)]);
    let common = 0;
    for (let i = 0; lines[0] && i < lines[0].length; i++) {
      const at = lines[0][i]!;
      if (!lines.every((line) => line[i] === at)) break;
      common = at;
    }
    return common;
  }
}

function valueOf(key: RivObject): number[] | undefined {
  switch (key.type) {
    case Type.KeyFrameDouble:
      return [key.number(Prop.doubleValue, 0)];
    case Type.KeyFrameColor:
      return rgba(key.number(Prop.colorValue, 0));
    case Type.KeyFrameBool:
      return [key.number(Prop.boolValue, 0)];
    case Type.KeyFrameId:
      return [key.id(Prop.idValue)];
    default:
      return undefined;
  }
}

/** The runtime's elastic easing. `easing` is in, out or in and out. */
function elastic(object: RivObject): (part: number) => number {
  const easing = object.number(Prop.elasticEasing, 1);
  const amplitude = object.number(Prop.elasticAmplitude, 1);
  const period = object.number(Prop.elasticPeriod, 1) || 0.5;
  const shift = amplitude < 1 ? period / 4 : (period / (2 * Math.PI)) * Math.asin(1 / amplitude);
  const wave = (time: number): number => {
    const near = Math.abs(time) / Math.abs(shift);
    const size = amplitude < 1 && near < 1 ? amplitude * near + 1 - near : amplitude;
    return size * 2 ** (-10 * Math.abs(time)) * Math.sin(((Math.abs(time) - shift) * 2 * Math.PI) / period);
  };
  if (easing === 0) return (u) => -wave(u - 1);
  if (easing === 2) return (u) => (u < 0.5 ? -0.5 * wave(u * 2 - 1) : 0.5 * wave(u * 2 - 1) + 1);
  return (u) => wave(u) + 1;
}

/** Tracks for one of the numbers of something derived. */
export function tracks(derived: Derived, property: Property, place = 0, write?: DraftTrack["write"]): DraftTrack[] {
  return [...derived.channels].map(([clip, channel]) => ({
    clip,
    property,
    channel: write ? channel : channel.map((key) => ({ ...key, value: [key.value[place]!] })),
    write,
  }));
}
