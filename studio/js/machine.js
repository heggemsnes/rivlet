// The bottom panel's second tab: inputs, states, transitions and listeners.
import { h, render } from "./dom.js";
import {
  actionOf, machineOf, newAction, newCondition, nodesOf, OPS, removeInput, removeState, renameInput, renameState, retypeInput, unique,
} from "./model.js";
import * as store from "./store.js";
import { icon, iconButton, numberField, select, textField } from "./ui.js";

const { state } = store;
const body = document.getElementById("machine");

/** Changes the state machine, and makes one first if there is none. */
const edit = (label, recipe, gesture) => store.change(label, (doc) => recipe(machineOf(doc), doc), gesture);

export function drawMachine() {
  if (state.tab !== "machine") return;
  const machine = state.doc.stateMachine;
  if (!machine) {
    render(body, h("div.empty.middle", { key: "none" },
      h("p", "Without a state machine, the first timeline plays by itself."),
      h("button.primary", { type: "button", onclick: () => edit("Add state machine", () => {}) }, "Add a state machine")));
    return;
  }
  const inputs = machine.inputs ?? [];
  render(body, h("div.columns", { key: "columns" },
    column("Inputs", inputs.map((it) => inputCard(it)), addInput, "Inputs are what the page sets, such as isHovered."),
    column("States", machine.states.map((it) => stateCard(machine, it)), addState),
    column("Transitions", (machine.transitions ?? []).map((it, i) => transitionCard(machine, it, i)), addTransition, "Transitions lead from one state to another when their conditions hold."),
    column("Listeners", (machine.listeners ?? []).map((it, i) => listenerCard(inputs, it, i)), inputs.length ? addListener : null,
      inputs.length ? "Listeners let the pointer set inputs." : "Add an input first. Listeners let the pointer set it.")));
}

const column = (title, cards, add, empty) =>
  h("section", { key: title, "data-column": title.toLowerCase() },
    h("header", {}, h("h3", title), h("span.count", String(cards.length)), add && iconButton("plus", `Add ${title.toLowerCase().slice(0, -1)}`, { onclick: add })),
    h("div.cards", {}, cards, !cards.length && h("p.empty", empty)));

const check = (label, checked, onset) => h("label.check", {}, h("input", { type: "checkbox", checked, "aria-label": label, onchange: (e) => onset(e.target.checked) }), h("span", String(checked)));

// ── Inputs ──────────────────────────────────────────────────────────────────────────────────────

function addInput() {
  edit("Add input", (m) => { m.inputs.push({ name: unique("input", new Set(m.inputs.map((i) => i.name))), type: "bool", default: false }); });
}

function inputCard(input) {
  const { name, type } = input;
  const setDefault = (v, g) => edit("Input default", (m) => { m.inputs.find((i) => i.name === name).default = v; }, g);
  return h("div.card", { key: name, "data-input": name },
    h("div.line", {},
      textField("Input name", name, (to) => edit("Rename input", (m) => renameInput(m, name, to))),
      iconButton("trash", `Delete ${name}`, { onclick: () => edit("Delete input", (m) => removeInput(m, name)) })),
    h("div.line", {},
      select("Input type", [["bool", "Bool"], ["trigger", "Trigger"], ["number", "Number"]], type, (to) => edit("Input type", (m) => retypeInput(m, name, to))),
      type === "bool" && check("Default", Boolean(input.default), setDefault),
      type === "number" && numberField({ label: "", title: "Default", value: input.default ?? 0, onset: setDefault })),
    state.mode === "preview" && h("div.line.live", { key: "live" }, h("span", "Live"), liveControl(input)));
}

/** Sets an input in the running preview. Also used by the display on the canvas. */
export function liveControl({ name, type }) {
  const value = store.previewInfo()?.inputs[name];
  if (type === "trigger") return h("button.live-button", { type: "button", "data-live": name, onclick: () => store.sendInput(name) }, icon("bolt"), "Fire");
  if (type === "number") return numberField({ label: name, value: value ?? 0, step: 0.1, onset: (v) => store.sendInput(name, v), "data-live": name });
  return h("button.live-button", { type: "button", role: "switch", "aria-checked": String(Boolean(value)), "data-live": name, onclick: () => store.sendInput(name, !value) }, h("i.switch"), String(Boolean(value)));
}

// ── States ──────────────────────────────────────────────────────────────────────────────────────

function addState() {
  edit("Add state", (m) => { m.states.push({ id: unique("state", new Set(m.states.map((s) => s.id))), ...(state.timelineId && { timelineId: state.timelineId }) }); });
}

function stateCard(machine, it) {
  const { id } = it;
  const set = (label, recipe, g) => edit(label, (m) => recipe(m.states.find((s) => s.id === id), m), g);
  const first = machine.initialState === id;
  const active = store.previewInfo()?.state === id;
  return h("div.card", { key: id, "data-state": id, "data-active": active ? "" : null },
    h("div.line", {},
      textField("State id", id, (to) => edit("Rename state", (m) => renameState(m, id, to))),
      active && h("span.badge", "Active"),
      iconButton("trash", `Delete ${id}`, { disabled: machine.states.length < 2, onclick: () => edit("Delete state", (m) => removeState(m, id)) })),
    h("div.line", {},
      select("Timeline", [["", "No timeline"], ...(state.doc.timelines ?? []).map((t) => [t.id, t.name ?? t.id])], it.timelineId, (v) => set("State timeline", (s) => {
        if (v) s.timelineId = v;
        else delete s.timelineId;
      })),
      numberField({ label: "×", title: "Speed", value: it.speed ?? 1, step: 0.05, min: 0.01, onset: (v, g) => set("Speed", (s) => { s.speed = v; }, g) })),
    h("label.check", {}, h("input", { type: "radio", name: "initial", checked: first, onchange: () => set("Initial state", (_s, m) => { m.initialState = id; }) }), h("span", "Starts here")));
}

// ── Transitions ─────────────────────────────────────────────────────────────────────────────────

function addTransition() {
  edit("Add transition", (m) => {
    const ids = m.states.map((s) => s.id);
    const to = ids.find((id) => id !== ids[0]) ?? ids[0];
    const input = m.inputs[0];
    // Without a condition it would fire at once, so it waits for something from the start.
    m.transitions.push({ from: ids[0], to, conditions: input ? [newCondition(input)] : [], blendMs: 200, ...(!input && { exitTime: 1 }) });
  });
}

function transitionCard(machine, it, index) {
  const set = (label, recipe, g) => edit(label, (m) => recipe(m.transitions[index], m), g);
  const states = machine.states.map((s) => [s.id, s.name ?? s.id]);
  const inputs = machine.inputs ?? [];
  const conditions = it.conditions ?? [];
  const now = store.previewInfo();
  const live = now?.blend && now.state === it.to && (it.from === now.blend.from || it.from === "*");
  return h("div.card", { key: index, "data-transition": index, "data-active": live ? "" : null },
    h("div.line", {},
      select("From", [["*", "Any state"], ...states], it.from, (v) => set("Transition", (t) => { t.from = v; })),
      h("span.arrow", "→"),
      select("To", states, it.to, (v) => set("Transition", (t) => { t.to = v; })),
      iconButton("trash", "Delete transition", { onclick: () => edit("Delete transition", (m) => { m.transitions.splice(index, 1); }) })),
    conditions.map((c, i) => condition(inputs, c, i, set)),
    h("div.line", {},
      numberField({ label: "Blend", title: "Blend in ms", value: it.blendMs ?? 0, unit: " ms", step: 10, digits: 0, min: 0, onset: (v, g) => set("Blend", (t) => { t.blendMs = v; }, g) }),
      numberField({
        label: "Exit", title: "Exit time, as a part of the state's timeline. Empty for none.", value: it.exitTime ?? null, step: 0.05, min: 0, optional: true, placeholder: "none",
        onset: (v, g) => set("Exit time", (t) => {
          if (v === null) delete t.exitTime;
          else t.exitTime = v;
        }, g),
      })),
    inputs.length > 0 && h("button.add", { type: "button", onclick: () => set("Add condition", (t) => { (t.conditions ??= []).push(newCondition(inputs[0])); }) }, icon("plus"), "Condition"),
    !conditions.length && typeof it.exitTime !== "number" && h("p.warning", { key: "warning" }, "Fires at once: it has no condition and no exit time."));
}

function condition(inputs, c, i, set) {
  const input = inputs.find((it) => it.name === c.input);
  const change = (recipe, g) => set("Condition", (t) => recipe(t.conditions, t.conditions[i]), g);
  return h("div.line.condition", { key: `c${i}` },
    select("Input", inputs.map((it) => [it.name, it.name]), c.input, (name) => change((all) => { all[i] = newCondition(inputs.find((it) => it.name === name)); })),
    input.type !== "trigger" && select("Comparison", OPS[input.type], c.op, (op) => change((_all, it) => { it.op = op; }), { class: "op" }),
    input.type === "trigger" && h("span.fires", "fires"),
    input.type === "bool" && select("Value", [["true", "true"], ["false", "false"]], String(c.value ?? true), (v) => change((_all, it) => { it.value = v === "true"; })),
    input.type === "number" && numberField({ label: "", title: "Value", value: c.value ?? 0, onset: (v, g) => change((_all, it) => { it.value = v; }, g) }),
    iconButton("cross", "Remove condition", { onclick: () => change((all) => { all.splice(i, 1); }) }));
}

// ── Listeners ───────────────────────────────────────────────────────────────────────────────────

const EVENTS = [["pointerEnter", "Pointer enters"], ["pointerLeave", "Pointer leaves"], ["pointerDown", "Pointer down"], ["pointerUp", "Pointer up"]];

function addListener() {
  edit("Add listener", (m) => {
    m.listeners.push({ ...(state.selected && { targetNodeId: state.selected }), event: "pointerDown", action: newAction(m.inputs[0]) });
  });
}

function listenerCard(inputs, it, index) {
  const set = (label, recipe, g) => edit(label, (m) => recipe(m.listeners[index]), g);
  const [kind, { input, value }] = actionOf(it);
  const targets = nodesOf(state.doc).list.map(({ node }) => [node.id, node.name ?? node.id]);
  return h("div.card", { key: index, "data-listener": index },
    h("div.line", {},
      select("Event", EVENTS, it.event, (v) => set("Listener", (l) => { l.event = v; })),
      iconButton("trash", "Delete listener", { onclick: () => edit("Delete listener", (m) => { m.listeners.splice(index, 1); }) })),
    h("div.line", {}, h("span", "on"), select("Target", [["", "Artboard"], ...targets], it.targetNodeId, (v) => set("Listener", (l) => {
      if (v) l.targetNodeId = v;
      else delete l.targetNodeId;
    }))),
    h("div.line", {},
      h("span", kind === "fireTrigger" ? "fires" : "sets"),
      select("Input", inputs.map((i) => [i.name, i.name]), input, (name) => set("Listener", (l) => { l.action = newAction(inputs.find((i) => i.name === name)); })),
      kind === "setBool" && select("Value", [["true", "true"], ["false", "false"]], String(value), (v) => set("Listener", (l) => { l.action.setBool.value = v === "true"; })),
      kind === "setNumber" && numberField({ label: "", title: "Value", value, onset: (v, g) => set("Listener", (l) => { l.action.setNumber.value = v; }, g) })));
}
