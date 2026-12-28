/** State machines: simple ones for plain animations, and those of dotLottie 2. */
import { type Cutout, Names } from "../draft.js";
import type { Report } from "../report.js";
import type { Action, Condition, Input, Listener, MigrateOptions, State, StateMachine, Transition } from "../types.js";
import { fields, items, text } from "./archive.js";
import { durationOf } from "./draw.js";
import type { Lottie } from "./format.js";

const inputOf = (part: Record<string, unknown>): string | undefined => text(part.inputName) ?? text(part.triggerName);

/** Starts out still, and plays `timelineId` when the page says so. */
export function interactiveMachine(kind: NonNullable<MigrateOptions["interactive"]>, timelineId: string): StateMachine {
  const states: State[] = [{ id: "idle" }, { id: "playing", timelineId }];
  const machine = (input: Input, transitions: Transition[]): StateMachine => ({ inputs: [input], initialState: "idle", states, transitions, listeners: [] });
  switch (kind) {
    case "hover":
      return machine({ name: "isHovered", type: "bool" }, [
        { from: "idle", to: "playing", conditions: [{ input: "isHovered", op: "eq", value: true }] },
        { from: "playing", to: "idle", conditions: [{ input: "isHovered", op: "eq", value: false }], blendMs: 200 },
      ]);
    case "click":
      // It stays at the end, and the next click plays it again.
      return machine({ name: "clickTrigger", type: "trigger" }, ["idle", "playing"].map((from) => ({ from, to: "playing", conditions: [{ input: "clickTrigger", op: "triggered" }] })));
    case "scroll":
      return machine({ name: "Visible", type: "bool" }, [{ from: "idle", to: "playing", conditions: [{ input: "Visible", op: "eq", value: true }] }]);
  }
}

export type MachineSource = {
  animations: readonly { id: string; lottie: Lottie }[];
  first: string;
};
/** `states[i].timelineId` is still missing; it is the timeline of `cutouts[cutoutOf[i]]`. */
export type MachineDraft = { machine: StateMachine; cutouts: Cutout[]; cutoutOf: number[]; /** Names of layers, by listener. */ targets: (string | undefined)[] };

const NUMBER_OPS: Readonly<Record<string, Condition["op"]>> = { Equal: "eq", NotEqual: "neq", GreaterThan: "gt", GreaterThanOrEqual: "gte", LessThan: "lt", LessThanOrEqual: "lte" };
const POINTER: Readonly<Record<string, Listener["event"]>> = { PointerDown: "pointerDown", PointerUp: "pointerUp", Click: "pointerUp", PointerEnter: "pointerEnter", PointerExit: "pointerLeave" };

export function readStateMachine(source: unknown, { animations, first }: MachineSource, report: Report): MachineDraft | undefined {
  const root = fields(source);
  // The first archives of version 2 have other names for these.
  const interactions = root.interactions ?? root.listeners;
  const all = items(root.states);
  // A machine can start in the global state, where nothing plays. That takes a state of its own here.
  const waits = (s: Record<string, unknown>): boolean => s.type === "GlobalState" && s.name === root.initial;
  const playing = all.filter((s) => text(s.name) && (s.type === "PlaybackState" || waits(s)));
  if (playing.every(waits)) {
    report.warn("dotlottie-state-machine", "The state machine has no states that play anything, and is left out.");
    return undefined;
  }
  const inputs = readInputs(root.inputs ?? root.triggers, report);
  const ended = eventsAtTheEnd(interactions);

  const names = new Names();
  const ids = new Map(playing.map((s) => [s.name as string, names.id(s.name as string, "state")]));
  const cutouts: Cutout[] = [];
  const cutoutOf = playing.map((s) => {
    const made = readPlayback(waits(s) ? { name: s.name, animation: s.animation } : s, animations, first, report);
    const at = cutouts.findIndex((c) => ["clip", "from", "to", "loop", "still", "speed"].every((k) => c[k as keyof Cutout] === made[k as keyof Cutout]));
    return at >= 0 ? at : cutouts.push(made) - 1;
  });
  const states = playing.map((s): State => {
    const [id, name] = [ids.get(s.name as string)!, s.name as string];
    const speed = typeof s.speed === "number" && s.speed > 0 ? s.speed : 1;
    if (items(s.entryActions).length + items(s.exitActions).length > 0) report.warn("dotlottie-actions", "What a state does when it is entered or left is not supported.", `state "${name}"`);
    return { id, ...(name !== id && { name }), ...(speed !== 1 && { speed }) };
  });

  const transitions = (state: Record<string, unknown>, from: string): Transition[] => {
    const at = `state "${text(state.name) ?? "global"}"`;
    return items(state.transitions).flatMap((transition): Transition[] => {
      const to = ids.get(text(transition.toState) ?? "");
      if (to === undefined) {
        report.warn("dotlottie-transition", `A transition to "${String(transition.toState)}", which plays nothing, is left out.`, at);
        return [];
      }
      const guards = items(transition.guards);
      const atEnd = guards.filter((g) => g.type === "Event" && ended.get(inputOf(g) ?? "")?.has(text(state.name) ?? ""));
      const conditions = guards.filter((g) => !atEnd.includes(g)).map((g) => readGuard(g, inputs));
      if (conditions.some((c) => c === undefined)) {
        report.warn("dotlottie-guard", "A transition with a condition that is not supported is left out.", at);
        return [];
      }
      const seconds = transition.type === "Tweened" && typeof transition.duration === "number" ? transition.duration : 0;
      return [{ from, to, ...(conditions.length > 0 && { conditions: conditions as Condition[] }), ...(seconds > 0 && { blendMs: Math.round(seconds * 1000) }), ...(atEnd.length > 0 && { exitTime: 1 }) }];
    });
  };

  const { listeners, targets } = readInteractions(interactions, inputs, ended, report);
  const initial = ids.get(text(root.initial) ?? "") ?? states[0]!.id;
  const made = [...playing.filter((s) => !waits(s)).flatMap((s) => transitions(s, ids.get(s.name as string)!)), ...all.filter((s) => s.type === "GlobalState").flatMap((s) => transitions(s, "*"))];
  // Events that have become exit times are not there for the page to send.
  const used = JSON.stringify([made, listeners]);
  const machine: StateMachine = {
    inputs: [...inputs.values()].filter((input) => !ended.has(input.name) || used.includes(JSON.stringify(input.name))),
    initialState: initial,
    states,
    transitions: made,
    listeners,
  };
  return { machine, cutouts, cutoutOf, targets };
}

function readInputs(source: unknown, report: Report): Map<string, Input> {
  const inputs = new Map<string, Input>();
  for (const { name: raw, type, value } of items(source)) {
    const name = text(raw);
    if (name === undefined || inputs.has(name)) continue;
    if (type === "Boolean") inputs.set(name, { name, type: "bool", ...(value === true && { default: true }) });
    else if (type === "Numeric") inputs.set(name, { name, type: "number", default: typeof value === "number" ? value : 0 });
    else if (type === "Event") inputs.set(name, { name, type: "trigger" });
    else report.warn("dotlottie-input", `Inputs of the type ${String(type)} are not supported.`, name);
  }
  return inputs;
}

/** Which part of which animation a state plays, and how. */
function readPlayback(state: Record<string, unknown>, animations: MachineSource["animations"], first: string, report: Report): Cutout {
  const at = `state "${String(state.name)}"`;
  const wanted = text(state.animation) ?? first;
  let clip = animations.findIndex((a) => a.id === wanted);
  if (clip < 0) {
    report.warn("dotlottie-missing", `The animation "${wanted}" is not in the archive; the first one is used.`, at);
    clip = 0;
  }
  const { lottie } = animations[clip]!;
  let [from, to] = [0, durationOf(lottie)];
  const segment = text(state.segment);
  if (segment !== undefined) {
    const marker = lottie.markers?.find((m) => m.cm?.trim() === segment);
    const start = (((marker?.tm ?? 0) - lottie.ip) / lottie.fr) * 1000;
    const length = ((marker?.dr ?? 0) / lottie.fr) * 1000;
    if (marker && length > 0 && start < to) [from, to] = [Math.max(0, start), Math.min(to, start + length)];
    else report.warn("dotlottie-segment", `There is no stretch of the animation marked "${segment}"; all of it plays.`, at);
  }
  const mode = text(state.mode) ?? "Forward";
  const [loops, bounces] = [state.loop === true, mode.endsWith("Bounce")];
  if (bounces && !loops) report.warn("dotlottie-bounce", "Playing back and forth only once is not supported; it plays one way.", at);
  if (loops && typeof state.loopCount === "number" && state.loopCount > 0) report.warn("dotlottie-loop-count", "A loop goes on for ever; the number of rounds is not used.", at);
  return { clip, name: String(state.name), from, to, speed: mode.startsWith("Reverse") ? -1 : 1, loop: loops ? (bounces ? "pingpong" : "loop") : "once", still: state.autoplay !== true };
}

function readGuard(guard: Record<string, unknown>, inputs: ReadonlyMap<string, Input>): Condition | undefined {
  const input = inputs.get(inputOf(guard) ?? "");
  if (!input) return undefined;
  if (guard.type === "Event" && input.type === "trigger") return { input: input.name, op: "triggered" };
  const op = NUMBER_OPS[text(guard.conditionType) ?? ""];
  const value = guard.compareTo;
  if (!op) return undefined;
  if (guard.type === "Numeric" && input.type === "number" && typeof value === "number") return { input: input.name, op, value };
  if (guard.type === "Boolean" && input.type === "bool" && typeof value === "boolean" && (op === "eq" || op === "neq")) return { input: input.name, op, value };
  return undefined;
}

/** Events that nothing but the end of a state sends, with those states. They become exit times. */
function eventsAtTheEnd(source: unknown): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const others = new Set<string>();
  for (const interaction of items(source)) {
    for (const action of items(interaction.actions)) {
      const event = inputOf(action);
      if (action.type !== "Fire" || event === undefined) continue;
      if (interaction.type === "OnComplete" && text(interaction.stateName)) out.set(event, new Set([...(out.get(event) ?? []), interaction.stateName as string]));
      else others.add(event);
    }
  }
  for (const event of others) out.delete(event);
  return out;
}

function readInteractions(source: unknown, inputs: ReadonlyMap<string, Input>, ended: ReadonlyMap<string, unknown>, report: Report): { listeners: Listener[]; targets: (string | undefined)[] } {
  const listeners: Listener[] = [];
  const targets: (string | undefined)[] = [];
  for (const interaction of items(source)) {
    const kind = String(interaction.type);
    const event = POINTER[kind];
    for (const action of items(interaction.actions)) {
      if (kind === "OnComplete" && action.type === "Fire" && ended.has(inputOf(action) ?? "")) continue;
      if (!event) {
        report.warn("dotlottie-interaction", `The interaction ${kind} is not supported.`);
        continue;
      }
      const made = readAction(action, inputs);
      if (!made) report.warn("dotlottie-interaction", `The action ${String(action.type)} is not supported.`, kind);
      else {
        listeners.push({ event, action: made });
        targets.push(text(interaction.layerName));
      }
    }
  }
  return { listeners, targets };
}

function readAction(action: Record<string, unknown>, inputs: ReadonlyMap<string, Input>): Action | undefined {
  const { type, value } = action;
  const input = inputs.get(inputOf(action) ?? "");
  if (type === "Fire" && input?.type === "trigger") return { fireTrigger: { input: input.name } };
  if (type === "SetBoolean" && input?.type === "bool" && typeof value === "boolean") return { setBool: { input: input.name, value } };
  if (type === "SetNumeric" && input?.type === "number" && typeof value === "number") return { setNumber: { input: input.name, value } };
  return undefined;
}
