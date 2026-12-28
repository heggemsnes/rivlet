/** Best-effort migration of Rive's binary `.riv` files. */
import { type Cutout, finish, Names } from "./draft.js";
import { LARGEST } from "./geometry.js";
import { Report, result } from "./report.js";
import { isRiv, type RivArtboard, readRiv, type RivFile } from "./rive/binary.js";
import { type Components, cutoutOf, draw } from "./rive/drawing.js";
import { Prop, Type } from "./rive/keys.js";
import { chooseMachine, readMachine } from "./rive/machine.js";
import { isA } from "./rive/schema.js";
import { Scope } from "./rive/scope.js";
import type { Component, Document, MigrateOptions, MigrationResult } from "./types.js";

export { isRiv };

/** What the migrator cannot bring along, by core type. The first that fits an object counts. */
const UNSUPPORTED: readonly { type: number; code: string; message: string }[] = [
  { type: Type.Text, code: "rive-text", message: "Text is not supported. Convert it to outlines in Rive first." },
  { type: Type.TextInput, code: "rive-text", message: "Text fields are not supported." },
  { type: Type.Image, code: "rive-image", message: "Images are not supported." },
  { type: Type.Mesh, code: "rive-mesh", message: "Meshes are not supported." },
  { type: Type.Constraint, code: "rive-constraint", message: "Constraints are not supported; the object stays where it was designed." },
  { type: Type.Joystick, code: "rive-joystick", message: "Joysticks are not supported." },
  { type: Type.DrawRules, code: "rive-draw-rules", message: "Draw rules are not supported; the order is as in the hierarchy." },
  { type: Type.AudioEvent, code: "rive-audio", message: "Audio is not supported." },
  { type: Type.Event, code: "rive-event", message: "Events are not supported." },
  { type: Type.NSlicer, code: "rive-n-slice", message: "N-slicing is not supported." },
  { type: Type.Feather, code: "rive-feather", message: "Feathering is not supported; the edge is sharp." },
  { type: Type.DashPath, code: "rive-dash", message: "Dashes are not supported; the line is whole." },
  { type: Type.ScriptedDrawable, code: "rive-script", message: "Scripts are not supported." },
  { type: Type.LayoutComponent, code: "rive-layout", message: "Layouts are not supported; what is in them may be out of place." },
];

function warnAboutObjects(board: RivArtboard, report: Report): void {
  const names = new Map<string, { message: string; names: string[]; count: number }>();
  board.slots.forEach((object, slot) => {
    if (!object || slot === 0) return;
    const found = UNSUPPORTED.find((entry) => object.is(entry.type));
    if (!found) return;
    const entry = names.get(found.code) ?? { message: found.message, names: [], count: 0 };
    entry.count++;
    const name = object.text(Prop.name) || board.slots[object.id(Prop.parentId, 0)]?.text(Prop.name);
    if (name && entry.names.length < 3 && !entry.names.includes(name)) entry.names.push(name);
    names.set(found.code, entry);
  });
  for (const [code, { message, names: where, count }] of names) report.warn(code, count > 1 ? `${message} (${count} of them)` : message, where.join(", ") || undefined);
  const animated = board.animations.some((a) => a.keyed.some((k) => k.properties.length > 0 && board.slots[k.objectId]?.is(Type.SkeletalComponent)));
  const skins = board.slots.filter((object) => object?.type === Type.Skin).length;
  if (skins > 0) {
    report.warn("rive-bones", `Bones are not in the format. What they do to ${skins} ${skins === 1 ? "path" : "paths"} is written ${animated ? "as keyframes for the outline" : "into the outline"}.`, board.object.text(Prop.name));
  }
}

function chooseArtboard(file: RivFile, wanted: string | number | undefined): number {
  if (file.artboards.length === 0) throw new Error(`there is no artboard in the .riv file${file.stopped ? `: ${file.stopped}` : ""}`);
  if (wanted === undefined) return 0;
  const index = typeof wanted === "number" ? wanted : file.artboards.findIndex((a) => a.object.text(Prop.name) === wanted);
  if (!file.artboards[index]) throw new Error(`there is no artboard ${JSON.stringify(wanted)} in the .riv file. It has: ${file.artboards.map((a) => a.object.text(Prop.name)).join(", ")}`);
  return index;
}

const sizeOf = ({ object }: RivArtboard): { width: number; height: number } => ({
  width: Math.min(LARGEST, Math.max(1, object.number(Prop.width, 0))),
  height: Math.min(LARGEST, Math.max(1, object.number(Prop.height, 0))),
});

export function migrateRive(bytes: Uint8Array, options: MigrateOptions = {}): MigrationResult {
  const file = readRiv(bytes);
  const report = new Report();
  const main = chooseArtboard(file, options.artboard);
  const board = file.artboards[main]!;
  if (file.stopped) report.warn("rive-incomplete", `Only the first part of the file could be read: ${file.stopped}.`);
  for (const [type, count] of file.unknownTypes) report.warn("rive-unknown-type", `Objects of core type ${type} are newer than this migrator and are left out (${count} of them).`);
  if (file.counts.has("DataBind") || file.counts.has("DataBindContext")) report.warn("rive-data-binding", "View models and data binding are not supported; values stay as designed.");

  const used = new Set<number>([main]);
  const seen = new Set<number>();
  const visit = (index: number): void => {
    const at = file.artboards[index];
    if (!at || seen.has(index)) return;
    seen.add(index);
    used.add(index);
    warnAboutObjects(at, report);
    for (const object of at.slots) if (object?.is(Type.NestedArtboard)) visit(object.id(Prop.nestedArtboard));
  };
  visit(main);

  const components = new ComponentShelf(file, report, main);
  const { width, height } = sizeOf(board);
  const offset = [board.object.number(Prop.originX, 0) * width, board.object.number(Prop.originY, 0) * height] as const;
  const scope = new Scope(board, report, offset);
  const drafts = draw(scope, { artboards: file.artboards, components, report });

  const machine = chooseMachine(board, options.stateMachine);
  const cutouts: Cutout[] = board.animations.map((_, i) => cutoutOf(board, i));
  const backwards = new Map<number, number>();
  for (const state of machine?.layers.flatMap((l) => l.states) ?? []) {
    const animation = state.object?.id(Prop.stateAnimation) ?? -1;
    if (!board.animations[animation] || (state.object?.number(Prop.stateSpeed, 1) ?? 1) >= 0 || backwards.has(animation)) continue;
    backwards.set(animation, cutouts.push(cutoutOf(board, animation, true)) - 1);
  }
  const { nodes, timelines, idsOf } = finish(drafts, cutouts, { restAtStart: false });
  const others = file.artboards.filter((_, i) => !used.has(i)).map((a) => `"${a.object.text(Prop.name)}"`);
  if (others.length > 0) report.warn("rive-artboards", `The file has more artboards, which are left out: ${others.join(", ")}. Choose one with the artboard option.`);
  if (board.machines.length > 1) report.warn("rive-state-machines", `Only the state machine "${machine?.object.text(Prop.animationName)}" is used, of ${board.machines.length}.`);

  // A single plain colour is the background of the artboard itself.
  const [first] = nodes;
  const plain = first?.name === "Background" && first.type === "rect" && typeof first.fill === "string" && !first.stroke && first.opacity === undefined && !timelines.some((t) => t.tracks.some((k) => k.nodeId === first.id));
  const stateMachine = machine && readMachine(machine, {
    board,
    report,
    timelineOf: (animation, back) => timelines[back ? (backwards.get(animation) ?? -1) : animation]?.id,
    nodesOf: idsOf,
  });
  const document: Document = {
    version: 1,
    name: options.name ?? board.object.text(Prop.name),
    artboard: { width, height, ...(plain && { background: first.fill as string }) },
    ...(components.made.length > 0 && { components: components.made }),
    nodes: plain ? nodes.slice(1) : nodes,
    timelines,
    ...(stateMachine && { stateMachine }),
  };
  return result(document, "rive", report.warnings);
}

/** Artboards that are used inside others, as components. */
class ComponentShelf implements Components {
  /** In the order they need each other. */
  readonly made: Component[] = [];
  private readonly names = new Names();
  private readonly shelf = new Map<number, { component: Component; ids: string[] }>();
  private readonly building = new Set<number>();

  constructor(
    private readonly file: RivFile,
    private readonly report: Report,
    main: number,
  ) {
    this.building.add(main);
  }

  use(artboard: number): ReturnType<Components["use"]> {
    const entry = this.shelf.get(artboard) ?? this.build(artboard);
    if (!entry) return undefined;
    const { component, ids } = entry;
    return {
      componentId: component.id,
      timelineOf: (animation) => ids[animation],
      // An instance plays the first timeline unless it is told of another.
      rest: () => {
        if (ids.length === 0) return undefined;
        const still = component.timelines.find((t) => t.name === REST);
        if (still) return still.id;
        const id = ids.includes("rest") ? "rest-still" : "rest";
        component.timelines.push({ id, name: REST, durationMs: 1, loop: "once", tracks: [] });
        return id;
      },
    };
  }

  private build(artboard: number): { component: Component; ids: string[] } | undefined {
    const board = this.file.artboards[artboard]!;
    const name = board.object.text(Prop.name);
    if (this.building.has(artboard)) {
      this.report.warn("rive-nested-ring", "An artboard that contains itself is left out.", name);
      return undefined;
    }
    this.building.add(artboard);
    const drafts = draw(new Scope(board, this.report, [0, 0]), { artboards: this.file.artboards, components: this, report: this.report }, 1);
    const { nodes, timelines } = finish(drafts, board.animations.map((_, i) => cutoutOf(board, i)), { restAtStart: false });
    const id = this.names.id(name, "component");
    const component: Component = { id, ...(name && name !== id && { name }), ...sizeOf(board), nodes, timelines };
    this.building.delete(artboard);
    this.made.push(component);
    const entry = { component, ids: timelines.map((t) => t.id) };
    this.shelf.set(artboard, entry);
    return entry;
  }
}
const REST = "At rest";

// Diagnostics

export type RiveInspection = {
  version: string;
  artboards: {
    name: string;
    width: number;
    height: number;
    objects: number;
    timelines: { name: string; durationMs: number; fps: number; loop: string }[];
    stateMachines: { name: string; layers: number; states: number; transitions: number; listeners: number; inputs: { name: string; type: string }[] }[];
  }[];
  /** How many there are of each core type that is brought along, and of each that is not. */
  supported: Record<string, number>;
  unsupported: Record<string, number>;
  /** Set when the file is damaged or newer than this reader. */
  stopped?: string;
};

const ALSO_UNSUPPORTED = new Set<number>([Type.DataBind, Type.BlendState, Type.FileAsset, Type.KeyFrameInterpolator]);
const EASINGS = new Set<number>([Type.CubicEaseInterpolator, Type.CubicValueInterpolator, Type.ElasticInterpolator]);

/** What is in a `.riv` file, without migrating it. */
export function inspectRive(bytes: Uint8Array): RiveInspection {
  const file = readRiv(bytes);
  const [supported, unsupported]: [Record<string, number>, Record<string, number>] = [{}, {}];
  const isUnsupported = (type: number): boolean => UNSUPPORTED.some((entry) => isA(type, entry.type)) || (!EASINGS.has(type) && [...ALSO_UNSUPPORTED].some((other) => isA(type, other)));
  for (const { type, name, count } of file.types()) {
    // An artboard is a layout too, and the only one that is understood.
    (type !== Type.Artboard && isUnsupported(type) ? unsupported : supported)[name] = count;
  }
  for (const [type, count] of file.unknownTypes) unsupported[`type ${type}`] = count;
  return {
    version: `${file.major}.${file.minor}`,
    artboards: file.artboards.map((board) => ({
      name: board.object.text(Prop.name),
      ...sizeOf(board),
      objects: board.slots.length,
      timelines: board.animations.map((_, i) => {
        const { name, from, to, loop } = cutoutOf(board, i);
        return { name, durationMs: Math.round(to - from), fps: board.animations[i]!.object.number(Prop.fps, 60), loop };
      }),
      stateMachines: board.machines.map((m) => ({
        name: m.object.text(Prop.animationName),
        layers: m.layers.length,
        states: m.layers.reduce((sum, l) => sum + l.states.length, 0),
        transitions: m.layers.reduce((sum, l) => sum + l.states.reduce((n, s) => n + s.transitions.length, 0), 0),
        listeners: m.listeners.length,
        inputs: m.inputs.flatMap((input) => (input ? [{ name: input.text(Prop.machinePartName), type: input.typeName.replace("StateMachine", "").toLowerCase() }] : [])),
      })),
    })),
    supported,
    unsupported,
    ...(file.stopped && { stopped: file.stopped }),
  };
}
