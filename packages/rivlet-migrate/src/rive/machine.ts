/** State machines. Rive runs several layers at once; a `.rivlet.json` has one, so one is chosen. */
import type { Report } from "../report.js";
import type { Action, Condition, Input, Listener, State, StateMachine, Transition } from "../types.js";
import type { RivArtboard, RivLayer, RivMachine, RivObject, RivState, RivTransition } from "./binary.js";
import { Names } from "../draft.js";
import { Prop, Type } from "./keys.js";
import { stretch } from "./scope.js";

export type MachineContext = {
  board: RivArtboard;
  report: Report;
  /** The timeline of an animation. `backwards` for states with a speed below zero. */
  timelineOf(animation: number, backwards: boolean): string | undefined;
  /** Ids of the nodes that an object became. */
  nodesOf(object: RivObject): string[];
};

const FLAG = { disabled: 1, durationIsPercent: 2, hasExitTime: 4, exitIsPercent: 8 } as const;
const NUMBER_OPS = ["eq", "neq", "lte", "gte", "lt", "gt"] as const;

export function chooseMachine(board: RivArtboard, wanted: string | undefined): RivMachine | undefined {
  if (wanted !== undefined) {
    const named = board.machines.find((m) => m.object.text(Prop.animationName) === wanted);
    if (!named) throw new Error(`there is no state machine "${wanted}" in the artboard`);
    return named;
  }
  return board.machines[board.object.id(Prop.defaultMachine)] ?? board.machines[0];
}

/** The layer where the most can happen. */
function chooseLayer(machine: RivMachine, report: Report): RivLayer | undefined {
  const weight = (layer: RivLayer): number =>
    layer.states.reduce((sum, s) => sum + (s.object?.is(Type.AnimationState) || s.object?.is(Type.BlendState) ? 1 : 0) + s.transitions.reduce((n, t) => n + 2 * t.conditions.length, 0), 0);
  const busy = machine.layers.filter((layer) => weight(layer) > 0);
  const best = [...busy].sort((a, b) => weight(b) - weight(a))[0] ?? machine.layers[0];
  const left = busy.filter((layer) => layer !== best).map((layer) => `"${layer.object.text(Prop.machinePartName)}"`);
  if (left.length > 0) report.warn("rive-layers", `Only one layer of a state machine can play at a time. Left out: ${left.join(", ")}.`, `layer "${best?.object.text(Prop.machinePartName)}"`);
  return best;
}

/** The animation of a state, which for a blend is the one it would start closest to. */
function animationOf(state: RivState, machine: RivMachine, report: Report): number {
  const { object } = state;
  if (object?.type === Type.AnimationState) return object.id(Prop.stateAnimation);
  if (!object?.is(Type.BlendState)) return -1;
  report.warn("rive-blend-state", "Blend states are not supported; the state plays one of its animations.", object.typeName);
  const input = machine.inputs[object.id(Prop.blendInput)];
  const start = input?.number(Prop.numberInput, 0) ?? 0;
  const off = (blend: RivObject): number => Math.abs(blend.number(Prop.blendValue, 0) - start);
  return [...state.blends].sort((a, b) => off(a) - off(b))[0]?.id(Prop.blendAnimation) ?? -1;
}

export function readMachine(machine: RivMachine, context: MachineContext): StateMachine | undefined {
  const { report, board } = context;
  const layer = chooseLayer(machine, report);
  if (!layer) return undefined;

  const names = new Map<number, Input>();
  machine.inputs.forEach((object, i) => {
    const name = object?.text(Prop.machinePartName);
    const type = object?.type === Type.StateMachineBool ? "bool" : object?.type === Type.StateMachineNumber ? "number" : object?.type === Type.StateMachineTrigger ? "trigger" : undefined;
    if (!object || !name || !type) return report.warn("rive-input", "An input without a name or of an unknown kind is left out.", name);
    if ([...names.values()].some((input) => input.name === name)) return report.warn("rive-input", "Several inputs have this name; only the first is kept.", name);
    names.set(i, { name, type, ...(type === "bool" && object.flag(Prop.boolInput, false) && { default: true }), ...(type === "number" && { default: object.number(Prop.numberInput, 0) }) });
  });

  const ids = new Names();
  const states = new Map<number, State>();
  const make = (index: number): State => {
    const state = layer.states[index]!;
    const animation = animationOf(state, machine, report);
    const speed = state.object?.is(Type.AnimationState) ? state.object.number(Prop.stateSpeed, 1) : 1;
    if (speed === 0) report.warn("rive-state-speed", "A state with a speed of 0 shows the drawing as designed.");
    const timelineId = speed === 0 ? undefined : context.timelineOf(animation, speed < 0);
    const kind = state.object?.type === Type.EntryState ? "Entry" : state.object?.type === Type.ExitState ? "Exit" : `State ${index + 1}`;
    const name = board.animations[animation]?.object.text(Prop.animationName) || kind;
    const id = ids.id(name, "state");
    return { id, ...(name !== id && { name }), ...(timelineId !== undefined && { timelineId }), ...(speed !== 0 && Math.abs(speed) !== 1 && { speed: Math.abs(speed) }) };
  };
  const stateAt = (index: number): State => {
    const known = states.get(index);
    if (known) return known;
    const made = make(index);
    states.set(index, made);
    return made;
  };

  // The entry needs no state of its own when it leads to one place at once.
  const entry = layer.states.findIndex((s) => s.object?.type === Type.EntryState);
  const start = layer.states[entry]?.transitions.filter((t) => !(t.object.number(Prop.transitionFlags, 0) & FLAG.disabled)) ?? [];
  const direct = start[0] && start[0].conditions.length === 0 && layer.states[start[0].object.id(Prop.stateTo)] ? start[0].object.id(Prop.stateTo) : -1;
  if (direct < 0 && entry < 0 && !layer.states.some((s) => s.object?.is(Type.AnimationState))) return undefined;
  const initial = stateAt(direct >= 0 ? direct : entry >= 0 ? entry : layer.states.findIndex((s) => s.object?.is(Type.AnimationState)));

  // Only what can be reached from there, or from any state.
  const queue = [...(direct >= 0 ? [direct] : entry >= 0 ? [entry] : []), ...layer.states.flatMap((s, i) => (s.object?.type === Type.AnyState ? [i] : []))];
  const seen = new Set(queue);
  const transitions: Transition[] = [];
  const fromAny: Transition[] = [];
  for (let index = queue.shift(); index !== undefined; index = queue.shift()) {
    const any = layer.states[index]!.object?.type === Type.AnyState;
    for (const transition of layer.states[index]!.transitions) {
      const to = transition.object.id(Prop.stateTo);
      if (!layer.states[to] || transition.object.number(Prop.transitionFlags, 0) & FLAG.disabled) continue;
      const made = readTransition(transition, any ? undefined : layer.states[index]!, names, context);
      if (!made) continue;
      (any ? fromAny : transitions).push({ from: any ? "*" : stateAt(index).id, to: stateAt(to).id, ...made });
      if (!seen.has(to)) queue.push(to);
      seen.add(to);
    }
  }
  warnAboutKept(layer, machine, context);
  return {
    inputs: [...names.values()],
    initialState: initial.id,
    states: [...states.values()],
    transitions: [...transitions, ...fromAny],
    listeners: machine.listeners.flatMap((listener) => readListener(listener.object, listener.types, listener.actions, names, context)),
  };
}

function readTransition({ object, conditions }: RivTransition, from: RivState | undefined, inputs: ReadonlyMap<number, Input>, { board, report }: MachineContext): Omit<Transition, "from" | "to"> | undefined {
  const made: Condition[] = [];
  for (const condition of conditions) {
    const input = inputs.get(condition.id(Prop.conditionInput));
    const op = condition.number(Prop.conditionOp, 0);
    if (condition.type === Type.TransitionTriggerCondition && input?.type === "trigger") made.push({ input: input.name, op: "triggered" });
    else if (condition.type === Type.TransitionBoolCondition && input?.type === "bool") made.push({ input: input.name, op: "eq", value: op === 0 });
    else if (condition.type === Type.TransitionNumberCondition && input?.type === "number") made.push({ input: input.name, op: NUMBER_OPS[op] ?? "eq", value: condition.number(Prop.conditionNumber, 0) });
    else {
      // Without the condition the transition would always fire, which is worse than never.
      report.warn("rive-condition", `A transition that depends on something other than an input is left out (${condition.typeName}).`);
      return undefined;
    }
  }
  const flags = object.number(Prop.transitionFlags, 0);
  const animation = from?.object?.type === Type.AnimationState ? board.animations[from.object.id(Prop.stateAnimation)] : undefined;
  const { from: begin, to: end } = animation ? stretch(animation) : { from: 0, to: 0 };
  const length = end - begin;
  const duration = object.number(Prop.transitionDuration, 0);
  const blendMs = Math.round(flags & FLAG.durationIsPercent ? (duration / 100) * length : duration);
  const exit = object.number(Prop.exitTime, 0);
  const exitTime = !(flags & FLAG.hasExitTime) || !length ? 0 : flags & FLAG.exitIsPercent ? exit / 100 : exit / length;
  if (exitTime > 0 && made.length > 0 && (animation?.object.number(Prop.loop, 0) ?? 0) !== 0) {
    report.warn("rive-exit-time", "An exit time in a loop only holds the transition back in the first round.", animation?.object.text(Prop.animationName));
  }
  return { ...(made.length > 0 && { conditions: made }), ...(blendMs > 0 && { blendMs }), ...(exitTime > 0 && { exitTime: Math.round(exitTime * 1e4) / 1e4 }) };
}

/**
 * In Rive a property stays where the last animation left it. Here it goes back to the design unless
 * the state's own timeline has it.
 */
function warnAboutKept(layer: RivLayer, machine: RivMachine, { board, report }: MachineContext): void {
  const quiet = { warn: () => undefined } as unknown as Report;
  const keys = (state: RivState): Map<string, string> => {
    const animation = board.animations[animationOf(state, machine, quiet)];
    return new Map(
      animation?.keyed.flatMap((k) =>
        k.properties.flatMap((p): [string, string][] => {
          const last = p.frames.at(-1);
          const object = board.slots[k.objectId];
          if (last?.type !== Type.KeyFrameDouble || !object) return [];
          const value = last.number(Prop.doubleValue, 0);
          const design = object.number(p.property, p.property === Prop.opacity || p.property === Prop.scaleX || p.property === Prop.scaleY ? 1 : 0);
          return Math.abs(value - design) > 1e-3 ? [[`${k.objectId}:${p.property}`, object.text(Prop.name) || object.typeName]] : [[`${k.objectId}:${p.property}`, ""]];
        }),
      ) ?? [],
    );
  };
  for (const state of layer.states) {
    const left = keys(state);
    for (const { object } of state.transitions) {
      const next = layer.states[object.id(Prop.stateTo)];
      if (!next || next.object?.type === Type.ExitState) continue;
      const taken = keys(next);
      const lost = [...left].filter(([key, name]) => name && !taken.has(key));
      if (lost.length === 0) continue;
      const name = (s: RivState): string => board.animations[s.object?.id(Prop.stateAnimation) ?? -1]?.object.text(Prop.animationName) ?? "a state";
      report.warn(
        "rive-kept-values",
        `"${name(state)}" leaves ${lost.length} ${lost.length === 1 ? "property" : "properties"} away from the design, and "${name(next)}" does not animate them. In Rive they stay; here they go back.`,
        [...new Set(lost.map(([, n]) => n))].slice(0, 3).join(", "),
      );
    }
  }
}

const EVENTS: Record<number, Listener["event"]> = { 0: "pointerEnter", 1: "pointerLeave", 2: "pointerDown", 3: "pointerUp", 6: "pointerUp" };

function readListener(listener: RivObject, types: readonly RivObject[], actions: readonly RivObject[], inputs: ReadonlyMap<number, Input>, { board, nodesOf, report }: MachineContext): Listener[] {
  const name = listener.text(Prop.machinePartName) || "listener";
  const kinds = types.length > 0 ? types.map((t) => t.number(Prop.inputTypeValue, 0)) : [listener.number(Prop.listenerType, 0)];
  const events = kinds.flatMap((kind) => {
    const event = EVENTS[kind];
    if (!event) report.warn("rive-listener", "Only enter, exit, down, up and click can be listened for.", name);
    return event ? [event] : [];
  });
  const made = actions.flatMap((action): Action[] => {
    const input = action.id(Prop.nestedInput) >= 0 ? undefined : inputs.get(action.id(Prop.actionInput));
    if (input && action.type === Type.ListenerTriggerChange && input.type === "trigger") return [{ fireTrigger: { input: input.name } }];
    if (input && action.type === Type.ListenerNumberChange && input.type === "number") return [{ setNumber: { input: input.name, value: action.number(Prop.actionNumber, 0) } }];
    if (input && action.type === Type.ListenerBoolChange && input.type === "bool") {
      const value = action.number(Prop.actionBool, 1);
      if (value <= 1) return [{ setBool: { input: input.name, value: value === 1 } }];
      report.warn("rive-listener", "A listener cannot switch an input back and forth; it is left out.", name);
      return [];
    }
    report.warn("rive-listener", `The action ${action.typeName} is not supported.`, name);
    return [];
  });
  const target = listener.id(Prop.listenerTarget);
  const object = target > 0 ? board.slots[target] : undefined;
  const nodes = object ? nodesOf(object) : [undefined];
  if (nodes.length === 0) report.warn("rive-listener", "What this listens to is not drawn, so the listener is left out.", name);
  return nodes.flatMap((node) => events.flatMap((event) => made.map((action): Listener => ({ ...(node !== undefined && { targetNodeId: node }), event, action }))));
}
