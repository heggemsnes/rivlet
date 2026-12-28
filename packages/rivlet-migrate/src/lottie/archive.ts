/** What is in a `.lottie` file. Version 1 has `animations/` and settings in the manifest, version 2 has `a/` and `s/`. */
import type { Report } from "../report.js";
import { Archive } from "../zip.js";
import { cleaned, isLottie, type Lottie } from "./format.js";

export type Playback = { speed: number; loop: boolean; backwards: boolean; bounce: boolean };
export type DotLottie = {
  animations: { id: string; lottie: Lottie; playback: Partial<Playback> }[];
  /** The animation to start with. */
  first: string;
  /** As in the file, unchecked. */
  machine?: { id: string; source: unknown };
};

type Fields = Record<string, unknown>;
export const fields = (value: unknown): Fields => (typeof value === "object" && value !== null ? (value as Fields) : {});
export const items = (value: unknown): Fields[] => (Array.isArray(value) ? value.map(fields) : []);
export const text = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);

export function readDotLottie(bytes: Uint8Array, report: Report): DotLottie {
  const archive = new Archive(bytes);
  const manifest = fields(archive.json("manifest.json"));
  const listed = items(manifest.animations);
  // Without a usable manifest, whatever looks like an animation is one.
  const found = archive.names.flatMap((name) => /^(?:a|animations)\/(.+)\.json$/.exec(name)?.[1] ?? []);
  const ids = listed.flatMap((entry) => text(entry.id) ?? []);
  if (ids.length === 0) report.warn("dotlottie-manifest", "The manifest lists no animations; those in the archive are used.");
  const animations = (ids.length > 0 ? ids : found).flatMap((id) => {
    const lottie = cleaned(archive.json(`a/${id}.json`) ?? archive.json(`animations/${id}.json`));
    if (isLottie(lottie)) return [{ id, lottie, playback: playbackOf(listed.find((entry) => entry.id === id) ?? {}) }];
    report.warn("dotlottie-missing", "The animation is in the manifest, but not in the archive as a Lottie file.", id);
    return [];
  });
  if (animations.length === 0) throw new Error("there is no animation in the .lottie archive");

  const start = fields(manifest.initial);
  if (listed.some((entry) => text(entry.initialTheme)) || items(manifest.themes).length > 0) report.warn("dotlottie-theme", "Themes are not supported; the colours are those of the animation itself.");
  const wanted = text(start.animation) ?? text(manifest.activeAnimationId);
  const first = animations.find((a) => a.id === wanted)?.id ?? animations[0]!.id;

  const machines = items(manifest.stateMachines).flatMap((entry) => text(entry.id) ?? []);
  const id = text(start.stateMachine) ?? machines[0];
  if (machines.length > 1) report.warn("dotlottie-state-machines", `Only the state machine "${id}" is used, of ${machines.length}.`);
  if (Array.isArray(manifest.states) && manifest.states.length > 0) report.warn("dotlottie-old-state-machine", "State machines from version 1 of dotLottie are not supported.");
  const source = id === undefined ? undefined : archive.json(`s/${id}.json`);
  if (id !== undefined && source === undefined) report.warn("dotlottie-missing", "The state machine is in the manifest, but not in the archive.", id);
  return { animations, first, ...(id !== undefined && source !== undefined && { machine: { id, source } }) };
}

function playbackOf(entry: Fields): Partial<Playback> {
  const mode = text(entry.playMode)?.toLowerCase() ?? "";
  return {
    ...(typeof entry.speed === "number" && entry.speed > 0 && { speed: entry.speed }),
    ...(typeof entry.loop === "boolean" && { loop: entry.loop }),
    ...(typeof entry.loop === "number" && { loop: entry.loop !== 0 }),
    ...((entry.direction === -1 || mode.startsWith("reverse")) && { backwards: true }),
    ...(mode.endsWith("bounce") && { bounce: true }),
  };
}
