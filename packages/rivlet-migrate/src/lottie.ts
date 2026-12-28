/** Migration of Lottie JSON and `.lottie` archives. */
import { type Cutout, type Draft, finish, group } from "./draft.js";
import { constant } from "./keyframes.js";
import { type DotLottie, type Playback, readDotLottie } from "./lottie/archive.js";
import { ComponentShelf, drawLottie, durationOf } from "./lottie/draw.js";
import { cleaned, isLottie, type Lottie } from "./lottie/format.js";
import { interactiveMachine, readStateMachine } from "./lottie/machine.js";
import { Report, result } from "./report.js";
import type { Document, MigrateOptions, MigrationResult, Node, SourceFormat } from "./types.js";
import { isZip } from "./zip.js";

/** Takes Lottie JSON, as text, bytes or parsed, or a `.lottie` archive. */
export function migrateLottie(input: Uint8Array | string | object, options: MigrateOptions = {}): MigrationResult {
  const report = new Report();
  if (input instanceof Uint8Array && isZip(input)) return migrateDotLottie(readDotLottie(input, report), report, options);
  const parsed = cleaned(input instanceof Uint8Array ? parse(new TextDecoder().decode(input)) : typeof input === "string" ? parse(input) : input);
  if (!isLottie(parsed)) throw new Error("this is not a Lottie animation: it needs w, h, fr, ip, op and layers");
  return migrateOne(parsed, {}, report, options, "lottie");
}

function parse(source: string): unknown {
  try {
    return JSON.parse(source.replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new Error(`this is not JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const MAX_DURATION = 24 * 60 * 60 * 1000;

/** With a size, a rate and a duration that can be used. */
function checked(lottie: Lottie, report: Report): Lottie {
  if (!(lottie.w > 0 && lottie.h > 0 && lottie.fr > 0)) throw new Error("the Lottie animation needs a width, a height and a frame rate above 0");
  if (durationOf(lottie) > MAX_DURATION) {
    report.warn("lottie-duration", "The animation is longer than a day; the rest is left out.");
    return { ...lottie, op: lottie.ip + (MAX_DURATION / 1000) * lottie.fr };
  }
  if (lottie.op > lottie.ip) return lottie;
  report.warn("lottie-duration", "The animation ends before it starts; only its first frame is used.");
  return { ...lottie, op: lottie.ip + 1 };
}

function migrateOne(source: Lottie, playback: Partial<Playback>, report: Report, options: MigrateOptions, format: SourceFormat): MigrationResult {
  const lottie = checked(source, report);
  const { interactive } = options;
  const { speed = 1, backwards = false, bounce = false } = playback;
  const loops = options.loop ?? (interactive === undefined || interactive === "hover" ? (playback.loop ?? true) : false);
  // Components keep their own time from when the document starts. That only fits a timeline that does the same.
  const steady = interactive === undefined && speed === 1 && !backwards && !(bounce && loops);
  const shelf = steady ? new ComponentShelf(lottie, report, loops ? "loop" : "once") : undefined;
  if (bounce && !loops) report.warn("dotlottie-bounce", "Playing back and forth only once is not supported; it plays one way.");

  const cutout: Cutout = { clip: 0, name: "main", from: 0, to: durationOf(lottie), speed: backwards ? -speed : speed, loop: loops ? (bounce ? "pingpong" : "loop") : "once" };
  const { nodes, timelines } = finish(drawLottie(lottie, report, 0, shelf), [cutout], { restAtStart: true });
  const document: Document = {
    version: 1,
    name: options.name ?? (lottie.nm || "Lottie animation"),
    artboard: { width: lottie.w, height: lottie.h },
    ...(shelf && shelf.made.length > 0 && { components: shelf.made }),
    nodes,
    timelines,
    ...(interactive && { stateMachine: interactiveMachine(interactive, timelines[0]!.id) }),
  };
  return result(document, format, report.warnings);
}

function migrateDotLottie(file: DotLottie, report: Report, options: MigrateOptions): MigrationResult {
  const wanted = options.animation;
  const only = file.animations.find((a) => a.id === (wanted ?? file.first));
  if (!only) throw new Error(`there is no animation "${wanted}" in the .lottie archive. It has: ${file.animations.map((a) => a.id).join(", ")}`);
  const machine = file.machine && wanted === undefined && options.interactive === undefined ? migrateMachine(file, file.machine, report, options) : undefined;
  if (machine) return machine;
  const others = file.animations.filter((a) => a !== only).map((a) => `"${a.id}"`);
  if (others.length > 0) report.warn("dotlottie-animations", `The archive has more animations, which are left out: ${others.join(", ")}. Choose one with the animation option.`);
  return migrateOne(only.lottie, only.playback, report, { ...options, name: options.name ?? (only.lottie.nm || only.id) }, "dotlottie");
}

/** All animations that the states play, on top of each other, with one at a time shown. */
function migrateMachine(file: DotLottie, { id, source }: NonNullable<DotLottie["machine"]>, report: Report, options: MigrateOptions): MigrationResult | undefined {
  const animations = file.animations.map((a) => ({ ...a, lottie: checked(a.lottie, report) }));
  const read = readStateMachine(source, { animations, first: file.first }, report);
  if (!read) return undefined;
  const { machine, cutouts, cutoutOf, targets } = read;
  // The drawing at rest is as when the machine starts.
  const start = cutoutOf[machine.states.findIndex((s) => s.id === machine.initialState)]!;
  const order = [start, ...cutouts.keys()].filter((c, i, list) => list.indexOf(c) === i);
  const used = [...new Set(cutouts.map((c) => c.clip))];
  const { w, h } = animations[cutouts[start]!.clip]!.lottie;

  const drafts = used.flatMap((clip): Draft[] => {
    const { lottie, id: name } = animations[clip]!;
    const children = drawLottie(lottie, report, clip);
    if (used.length === 1) return children;
    const scale = Math.min(w / lottie.w, h / lottie.h);
    const shown = (other: number): number => (other === clip ? 1 : 0);
    const tracks = used.map((other) => ({ clip: other, property: "opacity" as const, channel: constant([shown(other)]) }));
    return [group({ name, titled: true, opacity: shown(cutouts[start]!.clip), tracks, transform: { x: (w - lottie.w * scale) / 2, y: (h - lottie.h * scale) / 2, scaleX: scale, scaleY: scale }, children })];
  });
  const { nodes, timelines } = finish(drafts, order.map((c) => cutouts[c]!), { restAtStart: true });
  const timelineOf = (state: number): string => timelines[order.indexOf(cutoutOf[state]!)]!.id;

  const listeners = machine.listeners.flatMap((listener, i) => {
    const layer = targets[i];
    if (layer === undefined) return [listener];
    const found = named(nodes, layer);
    if (!found) report.warn("dotlottie-interaction", "The layer that this listens to is not drawn, so it listens to the whole artboard.", layer);
    return [{ ...(found && { targetNodeId: found.id }), ...listener }];
  });
  const document: Document = {
    version: 1,
    name: options.name ?? id,
    artboard: { width: w, height: h },
    nodes,
    timelines,
    stateMachine: { ...machine, states: machine.states.map((s, i) => ({ ...s, timelineId: timelineOf(i) })), listeners },
  };
  return result(document, "dotlottie", report.warnings);
}

const named = (nodes: readonly Node[], name: string): Node | undefined => {
  for (const node of nodes) {
    const found = (node.name ?? node.id) === name ? node : named(node.children ?? [], name);
    if (found) return found;
  }
  return undefined;
};
