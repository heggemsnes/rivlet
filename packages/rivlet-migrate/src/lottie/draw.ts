/** Draws a whole Lottie animation, with its compositions as components where that is wanted. */
import { type Cutout, type Draft, finish, Names } from "../draft.js";
import type { Report } from "../report.js";
import type { Component, Loop } from "../types.js";
import type { Lottie } from "./format.js";
import { type Components, drawLayers, type Size } from "./layers.js";
import { Scene } from "./scene.js";
import { Reader, steadyClock } from "./values.js";

/** Off by at most a fifth of a pixel in a drawing of 1000. */
const toleranceOf = ({ w, h }: Lottie): number => Math.max(w, h) * 2e-4;

export const durationOf = ({ ip, op, fr }: Lottie): number => ((op - ip) / fr) * 1000;

/** `clip` tells several animations in one document apart. Without `shelf`, compositions are written out in place. */
export function drawLottie(lottie: Lottie, report: Report, clip = 0, shelf?: ComponentShelf): Draft[] {
  if (lottie.ddd === 1) report.warn("lottie-3d", "3D is not supported; only what happens in the plane is kept.");
  const reader = new Reader(lottie, report, toleranceOf(lottie));
  const scene = new Scene(reader, steadyClock([lottie.ip, lottie.op], lottie.ip, 1000 / lottie.fr), clip);
  return drawLayers(scene, lottie.layers, { lottie, components: shelf, trail: [] });
}

export class ComponentShelf implements Components {
  /** In the order they need each other. */
  readonly made: Component[] = [];
  private readonly known = new Map<string, { componentId: string; timelineId: string }>();
  private readonly names = new Names();

  constructor(
    private readonly lottie: Lottie,
    private readonly report: Report,
    private readonly loop: Loop,
  ) {}

  use(refId: string, name: string, { w, h }: Size, window: readonly [number, number], draw: (scene: Scene) => Draft[]): { componentId: string; timelineId: string } {
    const key = [refId, w, h, ...window.map((t) => t.toFixed(3))].join();
    const known = this.known.get(key);
    if (known) return known;
    const perFrame = 1000 / this.lottie.fr;
    const reader = new Reader(this.lottie, this.report, toleranceOf(this.lottie));
    // Drawing it adds the components that it needs, which have to come first.
    const drafts = draw(new Scene(reader, steadyClock(window, window[0], perFrame), 0));
    const cutout: Cutout = { clip: 0, name: "main", from: 0, to: (window[1] - window[0]) * perFrame, loop: this.loop };
    const { nodes, timelines } = finish(drafts, [cutout], { restAtStart: true });
    const id = this.names.id(name, "component");
    this.made.push({ id, ...(name !== id && { name }), width: Math.max(1, w), height: Math.max(1, h), nodes, timelines });
    const made = { componentId: id, timelineId: timelines[0]!.id };
    this.known.set(key, made);
    return made;
  }
}
