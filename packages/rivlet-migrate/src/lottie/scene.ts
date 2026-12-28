/** A composition with its clock: reads properties as channels in milliseconds, and makes tracks of them. */
import type { DraftTrack } from "../draft.js";
import { type Channel, fuse, type FuseOptions, sample, varies } from "../keyframes.js";
import type { Layout } from "../geometry.js";
import type { Report } from "../report.js";
import type { Property, Transform } from "../types.js";
import type { Bezier, Prop, SplitPosition } from "./format.js";
import type { Clock, Reader } from "./values.js";

/** What of a value matters to the eye. */
export const FINE = { opacity: 2e-3, rotation: 0.03, scale: 5e-4, color: 2e-3, trim: 1e-3 } as const;

export const mapped = (channel: Channel, change: (value: number) => number): Channel => channel.map((key) => ({ ...key, value: key.value.map(change) }));
/** The value that a channel has when it starts, or always. */
export const initial = (channel: Channel): number => sample(channel, 0)[0]!;

export class Scene {
  constructor(
    readonly reader: Reader,
    readonly clock: Clock,
    /** Which of several animations this is. */
    readonly clip: number,
  ) {}

  get report(): Report {
    return this.reader.report;
  }
  get tolerance(): number {
    return this.reader.tolerance;
  }

  toMs(channel: Channel, tolerance: number): Channel {
    return this.clock.toMs(channel, { tolerance });
  }

  number(prop: Prop | undefined, fallback: number, path: string, tolerance = this.tolerance): Channel {
    return this.toMs(this.reader.number(prop, fallback, path), tolerance);
  }
  numbers(prop: Prop | undefined, fallback: readonly number[], path: string, tolerance = this.tolerance): Channel[] {
    return this.reader.numbers(prop, fallback, path).map((channel) => this.toMs(channel, tolerance));
  }
  position(prop: Prop | SplitPosition | undefined, path: string): [Channel, Channel] {
    const [x, y] = this.reader.position(prop, path);
    return [this.toMs(x, this.tolerance / 2), this.toMs(y, this.tolerance / 2)];
  }
  outline(prop: Prop<Bezier> | undefined, path: string): { channel: Channel; layout: Layout } | undefined {
    const read = this.reader.outline(prop, path);
    return read && { ...read, channel: this.toMs(read.channel, this.tolerance) };
  }

  fuse(channels: readonly Channel[], compute: (...values: (readonly number[])[]) => readonly number[], options: Partial<FuseOptions> = {}): Channel {
    return fuse(channels, (values) => compute(...values), { tolerance: this.tolerance, ...options });
  }

  /** Nothing when the channel stands still. */
  track(property: Property, channel: Channel, write?: DraftTrack["write"]): DraftTrack[] {
    return varies(channel) ? [{ clip: this.clip, property, channel, write }] : [];
  }

  /** A transform, with tracks for what of it moves. */
  part(moving: Partial<Record<"x" | "y" | "rotation" | "scaleX" | "scaleY", Channel>>, fixed: Transform = {}): Part {
    const entries = Object.entries(moving) as ["x" | "y" | "rotation" | "scaleX" | "scaleY", Channel][];
    return {
      transform: { ...fixed, ...Object.fromEntries(entries.map(([property, channel]) => [property, initial(channel)])) },
      tracks: entries.flatMap(([property, channel]) => this.track(property, channel)),
    };
  }
}

export type Part = { transform: Transform; tracks: DraftTrack[] };
