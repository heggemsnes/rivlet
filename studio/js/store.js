// The editor's state, and the only way to change it. Every change to the document makes a new one
// and lets the engine read it first. What the engine refuses never becomes the document, so there
// is always something that can be drawn and exported.
import { Instance } from "./engine.js";
import * as model from "./model.js";
import { hostInputs as hostInputsOf } from "../../rivlet-export.js";

export const PRESETS = ["compass", "paper-plane", "theme-orb", "bell", "spark", "vinyl", "rocket", "bookmark"];
const HISTORY = 300;

export const state = {
  doc: model.blank(),
  /** The id of the selected node. */
  selected: null,
  /** The selected keyframe: `{ nodeId, property, t }`. */
  key: null,
  timelineId: null,
  time: 0,
  playing: false,
  speed: 1,
  /** "edit" or "preview". */
  mode: "edit",
  autoKey: false,
  /** "timeline" or "machine". */
  tab: "timeline",
  /** Ids of groups that are closed in the layer list. */
  closed: new Set(),
  /** Id of the node whose name is being typed. */
  renaming: null,
  toast: null,
};

let json = JSON.stringify(state.doc);
let saved = json;
let past = [];
let future = [];
let gestureNow = null;
/** The document in the engine, for editing and for the preview. */
let live;
let preview = null;
let posed = "";
let boxes = null;
/** The clock of a timeline that plays, without its loops. */
let clock = 0;

// ── Telling the panels ──────────────────────────────────────────────────────────────────────────

let frame = 0;
let drawAll = () => {};
let reasons = new Set();

/** `draw(reasons)` is called at most once per frame, when something has changed. */
export function onFrame(draw) {
  drawAll = draw;
}

/** `reason` is "all", or "time" when only the playhead has moved. */
export function invalidate(reason = "all") {
  reasons.add(reason);
  frame ||= requestAnimationFrame(tick);
}

let lastTick = 0;
function tick(now) {
  frame = 0;
  const dt = lastTick ? Math.min(now - lastTick, 250) : 0;
  const moving = state.mode === "preview" ? stepPreview(dt) : state.playing && advance(dt);
  lastTick = moving ? now : 0;
  const why = reasons;
  reasons = new Set();
  drawAll(why);
  if (moving) invalidate("time");
}

let toastTimer;
/** `kind` is "info" or "error". */
export function toast(text, kind = "info") {
  clearTimeout(toastTimer);
  state.toast = { text, kind };
  toastTimer = setTimeout(() => {
    state.toast = null;
    invalidate();
  }, kind === "error" ? 7000 : 3500);
  invalidate();
}

// ── The document and its history ────────────────────────────────────────────────────────────────

export const canUndo = () => past.length > 0;
export const canRedo = () => future.length > 0;
export const isDirty = () => json !== saved;

const moment = (label) => ({ label, doc: state.doc, json, selected: state.selected, timelineId: state.timelineId });

/** Opens a document in the engine. Answers false, and says why, when it is not valid. */
function open(doc, text) {
  let next;
  try {
    next = new Instance(text);
  } catch (error) {
    toast(sentence(error.message), "error");
    return false;
  }
  live?.close();
  live = next;
  posed = "";
  state.doc = doc;
  json = text;
  if (preview) startPreview();
  settle();
  invalidate();
  return true;
}

const sentence = (text) => `${text[0].toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? "" : "."}`;

/** Lets go of what is no longer in the document. */
function settle() {
  const { doc } = state;
  if (state.selected && !model.nodesOf(doc).byId.has(state.selected)) state.selected = null;
  if (!model.timelineOf(doc, state.timelineId)) state.timelineId = doc.timelines?.[0]?.id ?? null;
  const timeline = currentTimeline();
  if (state.key && !model.keyAt(model.trackOf(timeline, state.key.nodeId, state.key.property), state.key.t)) state.key = null;
  if (!timeline) state.playing = false;
  state.time = model.clamp(state.time, 0, timeline?.durationMs ?? 0);
}

/**
 * Changes the document. `recipe` gets a copy to change, and may answer false to drop it. Changes
 * with the same `gesture` (any object, one per drag) become one step in the history.
 */
export function change(label, recipe, gesture = null) {
  const doc = model.clone(state.doc);
  if (recipe(doc) === false) return false;
  return accept(label, doc, gesture);
}

function accept(label, doc, gesture = null) {
  const text = JSON.stringify(doc);
  if (text === json) return true;
  const before = moment(label);
  if (!open(doc, text)) return false;
  if (!gesture || gesture !== gestureNow) {
    past.push(before);
    if (past.length > HISTORY) past.shift();
  }
  gestureNow = gesture;
  future = [];
  return true;
}

function travel(from, to) {
  const there = from.pop();
  if (!there) return;
  to.push(moment(there.label));
  gestureNow = null;
  state.key = null;
  state.selected = there.selected;
  state.timelineId = there.timelineId;
  open(there.doc, there.json);
}
export const undo = () => travel(past, future);
export const redo = () => travel(future, past);

/** Replaces the whole document. It can be undone like anything else. */
export function replaceDocument(doc, label = "Open") {
  doc.name ||= "Untitled";
  doc.timelines ??= [];
  if (!accept(label, doc)) return false;
  Object.assign(state, { selected: null, key: null, time: 0, playing: false, closed: new Set(), timelineId: doc.timelines[0]?.id ?? null });
  // Undoing an "open" is not a change that needs saving.
  saved = json;
  return true;
}

export function openText(text) {
  let doc;
  try {
    // By way of the engine, which leaves only what it knows and writes all colours alike.
    const read = new Instance(text);
    doc = read.toJSON();
    read.close();
  } catch (error) {
    toast(sentence(error.message), "error");
    return false;
  }
  return replaceDocument(doc);
}

export async function openPreset(name) {
  const response = await fetch(`../animations/${name}.rivlet.json`).catch(() => null);
  if (!response?.ok) {
    toast(`${name} could not be loaded. Is the server running?`, "error");
    return false;
  }
  return openText(await response.text());
}

/** The document as text for a file, in the engine's own words. */
export const exportText = () => `${model.format(live.toJSON())}\n`;

export function markSaved() {
  saved = json;
  invalidate();
}

// ── SVG ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * Adds the layers of an SVG on top, or makes them the document when `replace` is set or there is
 * nothing else in it.
 */
export function importSvg(svg, { name = "", replace = false } = {}) {
  let read;
  try {
    read = Instance.fromSvg(svg);
  } catch (error) {
    toast(sentence(error.message), "error");
    return false;
  }
  const found = read.toJSON();
  const { warnings } = read;
  read.pose(-1, 0);
  const bounds = read.bounds();
  read.close();
  if (!found.nodes.length) {
    toast(warnings[0] ? sentence(warnings[0]) : "There are no shapes in this SVG.", "error");
    return false;
  }
  for (const top of found.nodes) model.descend(top, (node) => centrePivot(node, bounds.get(node.id)?.local));
  const label = found.name || name || "Import";
  let done;
  if (replace || !state.doc.nodes.length) {
    const doc = { ...model.blank(label), artboard: found.artboard, nodes: found.nodes };
    done = replaceDocument(doc, "Import SVG");
    // Nobody has a file of this yet.
    saved = "";
    if (done) state.selected = state.doc.nodes.at(-1).id;
  } else {
    let id;
    done = change("Import SVG", (doc) => {
      const nodes = found.nodes.length > 1 ? [{ id: model.slug(label) || "import", name: label, type: "group", children: found.nodes }] : found.nodes;
      model.renumber(doc, nodes);
      if (nodes[0].type === "group" && !nodes[0].transform) centrePivot(nodes[0], around(found.nodes.map((n) => bounds.get(n.id)?.world)));
      doc.nodes.push(...nodes);
      id = nodes[0].id;
    });
    if (done) select(id);
  }
  if (done) {
    const more = warnings.length > 1 ? ` (and ${warnings.length - 1} more)` : "";
    toast(warnings.length ? `Imported. ${sentence(warnings[0])}${more}` : `Imported ${label}.`);
  }
  return done;
}

const around = (all) => {
  const b = all.filter(Boolean);
  return b.length ? [Math.min(...b.map((x) => x[0])), Math.min(...b.map((x) => x[1])), Math.max(...b.map((x) => x[2])), Math.max(...b.map((x) => x[3]))] : null;
};

/** SVG layers turn about the corner of the page. Their own centre is what one expects here. */
function centrePivot(node, box) {
  if (!box || node.transform?.pivotX || node.transform?.pivotY) return;
  model.setPivot(node, model.round((box[0] + box[2]) / 2), model.round((box[1] + box[3]) / 2));
}

// ── Selection, time and mode ────────────────────────────────────────────────────────────────────

export function select(id) {
  gestureNow = null;
  state.selected = id;
  if (state.key?.nodeId !== id) state.key = null;
  // Open the groups around it, so that it can be seen in the list.
  for (let up = id && model.place(state.doc, id)?.parent; up; up = model.place(state.doc, up.id).parent) state.closed.delete(up.id);
  invalidate();
}

export function selectKey(key) {
  state.key = key;
  if (key) state.selected = key.nodeId;
  invalidate();
}

export const selectedNode = () => (state.selected ? model.find(state.doc, state.selected) : null);
export const currentTimeline = () => model.timelineOf(state.doc, state.timelineId);

export function setTimeline(id) {
  Object.assign(state, { timelineId: id, key: null, time: 0, playing: false });
  invalidate();
}

export function setTime(t) {
  state.time = model.clamp(Math.round(t), 0, currentTimeline()?.durationMs ?? 0);
  clock = state.time;
  invalidate();
}

export function play(on = !state.playing) {
  const timeline = currentTimeline();
  if (state.mode !== "edit" || !timeline) return;
  state.playing = on;
  if (on) {
    clock = timeline.loop === "once" && state.time >= timeline.durationMs ? 0 : state.time;
  } else {
    // Whole milliseconds, so that a new keyframe gets a tidy time.
    state.time = Math.round(state.time);
  }
  invalidate();
}

function advance(dt) {
  const timeline = currentTimeline();
  clock += dt * state.speed;
  state.time = model.localTime(timeline, clock);
  reasons.add("time");
  if (timeline.loop === "once" && clock >= timeline.durationMs) {
    state.playing = false;
    reasons.add("all");
  }
  return state.playing;
}

// ── The pose on the canvas ──────────────────────────────────────────────────────────────────────

/** Poses the document at the playhead, unless it is there already. */
function pose() {
  const index = state.doc.timelines?.findIndex((t) => t.id === state.timelineId) ?? -1;
  const wanted = `${index}@${state.time}`;
  if (posed === wanted) return live;
  live.pose(index, state.time);
  posed = wanted;
  boxes = null;
  return live;
}

/** What the canvas should draw now. */
export const shown = () => preview?.instance ?? pose();

/** The visible nodes where they are now, by id. */
export function bounds() {
  pose();
  return (boxes ??= live.bounds());
}

/** The values of one node at the playhead. */
export function values(id) {
  const found = pose().props(model.nodesOf(state.doc).byId.get(id));
  // A path that does not move keeps the words it was written with.
  if ("d" in found && !model.trackOf(currentTimeline(), id, "d")) found.d = model.find(state.doc, id).d;
  return found;
}

/** The id of the topmost shape at a point on the artboard, or null. */
export function pick(x, y) {
  const at = pose().pick(x, y);
  return at < 0 ? null : model.nodesOf(state.doc).list[at].node.id;
}

// ── Changing what a track can move ──────────────────────────────────────────────────────────────

/**
 * Sets values as the canvas and the inspector do it. With Auto-Key they become keyframes at the
 * playhead. Without it they change the keyframe that is there, or else the design.
 */
export function setValues(id, wanted, gesture = null, label = "Edit") {
  const held = [];
  const done = change(label, (doc) => {
    const node = model.find(doc, id);
    const timeline = model.timelineOf(doc, state.timelineId);
    for (const [property, raw] of Object.entries(wanted)) {
      const value = model.tidy(property, raw);
      const track = model.trackOf(timeline, id, property);
      if (timeline && (state.autoKey || model.keyAt(track, state.time))) model.putKey(timeline, id, property, state.time, value);
      else if (track) held.push(property);
      else model.PROPERTIES[property].set(node, value);
    }
    return held.length < Object.keys(wanted).length;
  }, gesture);
  if (held.length) {
    const names = held.map((p) => model.PROPERTIES[p].label).join(" and ");
    toast(`${names} ${held.length > 1 ? "are" : "is"} animated, with no keyframe here. Turn on Auto-Key to add one.`);
  }
  return done;
}

/** Adds a keyframe with the value of the moment, or removes the one at the playhead. */
export function toggleKey(id, property) {
  const now = values(id)[property];
  change("Keyframe", (doc) => {
    const timeline = model.timelineOf(doc, state.timelineId) ?? addTimelineTo(doc);
    if (!model.removeKey(timeline, id, property, state.time)) model.putKey(timeline, id, property, state.time, model.tidy(property, now));
  });
}

function addTimelineTo(doc) {
  const timeline = model.newTimeline(doc, "Timeline 1");
  (doc.timelines ??= []).push(timeline);
  state.timelineId = timeline.id;
  return timeline;
}

/** Changes a node's own fields, those that no track can move. */
export const editNode = (id, label, recipe, gesture) => change(label, (doc) => recipe(model.find(doc, id), doc), gesture);

/** Moves the pivot without moving the drawing. Position keyframes move along with the design. */
export function setPivot(id, x, y, gesture) {
  change("Pivot", (doc) => {
    const [dx, dy] = model.setPivot(model.find(doc, id), model.round(x), model.round(y));
    for (const t of doc.timelines ?? []) {
      for (const [property, d] of [["x", dx], ["y", dy]]) {
        for (const key of model.trackOf(t, id, property)?.keyframes ?? []) key.value = model.round(key.value + d, 4);
      }
    }
  }, gesture);
}

/** Removes the selected keyframe, or else the selected node. */
export function removeSelected() {
  const { key, selected } = state;
  if (key) change("Delete keyframe", (doc) => model.removeKey(model.timelineOf(doc, state.timelineId), key.nodeId, key.property, key.t));
  else if (selected) change("Delete", (doc) => model.removeNode(doc, selected));
}

export function duplicateSelected() {
  if (!state.selected) return;
  let id;
  if (change("Duplicate", (doc) => { id = model.duplicate(doc, state.selected); })) select(id);
}

/** Adds a new shape in the middle of the artboard, over the selected node or in the selected group. */
export function addNode(type) {
  const { width, height } = state.doc.artboard;
  const size = Math.max(1, Math.round(Math.min(width, height) / 4));
  const [cx, cy] = [Math.round(width / 2), Math.round(height / 2)];
  const [x, y] = [cx - Math.round(size / 2), cy - Math.round(size / 2)];
  const shapes = {
    group: { children: [] },
    rect: { x, y, w: size, h: size, fill: "#2f6bff" },
    circle: { cx, cy, r: Math.round(size / 2), fill: "#ffb224" },
    path: {
      d: `M${x} ${cy}C${x + model.round(size / 3)} ${y} ${x + model.round((size * 2) / 3)} ${y + size} ${x + size} ${cy}`,
      stroke: { color: "#2f6bff", width: Math.max(1, Math.round(size / 15)), cap: "round", join: "round" },
    },
  };
  let id;
  const done = change(`Add ${type}`, (doc) => {
    const node = { id: type, type, transform: { pivotX: cx, pivotY: cy }, ...shapes[type] };
    model.renumber(doc, [node]);
    id = node.id;
    model.insert(doc, [node], state.selected);
  });
  if (done) select(id);
}

/** Adds an instance of a component in the middle of the artboard. */
export function addInstance(componentId) {
  let id;
  const done = change("Add instance", (doc) => {
    const { name, width, height } = doc.components.find((c) => c.id === componentId);
    const [x, y] = [(doc.artboard.width - width) / 2, (doc.artboard.height - height) / 2].map((v) => model.round(v));
    const node = { id: componentId, ...(name && { name }), type: "instance", componentId, transform: { x, y, pivotX: width / 2, pivotY: height / 2 } };
    model.renumber(doc, [node]);
    id = node.id;
    model.insert(doc, [node], state.selected);
  });
  if (done) select(id);
}

/** Puts the selected node in a new group, or adds an empty group. */
export function group() {
  if (!state.selected) return addNode("group");
  const box = bounds().get(state.selected)?.local;
  let id;
  const done = change("Group", (doc) => {
    const { list, at, node } = model.place(doc, state.selected);
    const parent = { id: "group", type: "group" };
    model.renumber(doc, [parent]);
    parent.children = [node];
    // Around the child as it is drawn, so that turning the group feels right from the start.
    if (box) {
      const t = node.transform ?? {};
      const [px, py] = [t.pivotX ?? 0, t.pivotY ?? 0];
      const [mx, my] = model.apply(model.linear(t), (box[0] + box[2]) / 2 - px, (box[1] + box[3]) / 2 - py);
      parent.transform = { pivotX: model.round(mx + px + (t.x ?? 0)), pivotY: model.round(my + py + (t.y ?? 0)) };
    }
    list[at] = parent;
    id = parent.id;
  });
  if (done) select(id);
}

// ── Preview ─────────────────────────────────────────────────────────────────────────────────────

/** Plays the document from the start with its state machine, as a website would. */
export function startPreview() {
  preview?.instance.close();
  preview = { instance: new Instance(json), info: null, hovered: false };
  preview.instance.step(0);
  preview.info = preview.instance.info;
  lastTick = 0;
  invalidate();
}

export function setMode(mode) {
  if (mode === state.mode) return;
  Object.assign(state, { mode, playing: false, renaming: null });
  if (mode === "preview") {
    startPreview();
  } else {
    preview.instance.close();
    preview = null;
  }
  invalidate();
}

function stepPreview(dt) {
  const moving = preview.instance.step(dt);
  const { state: before, blend } = preview.info;
  preview.info = preview.instance.info;
  // The panels show which state is active, so they need to hear about more than the time.
  if (preview.info.state !== before || Boolean(preview.info.blend) !== Boolean(blend)) reasons.add("all");
  reasons.add("time");
  return moving;
}

export const previewInfo = () => preview?.info ?? null;

export function sendInput(name, value) {
  if (!preview) return;
  const input = state.doc.stateMachine?.inputs?.find((i) => i.name === name);
  if (input?.type === "trigger") preview.instance.fire(name);
  else if (input?.type === "number") preview.instance.setNumber(name, value);
  else if (input) preview.instance.setBool(name, value);
  preview.info = preview.instance.info;
  invalidate();
}

/** The inputs that the pointer drives here, as the page would. The editor has nothing to scroll into view. */
export const hostInputs = () => hostInputsOf(state.doc).filter((name) => name !== "Visible");

/**
 * Passes the pointer on to the listeners. Also does what a page does around an animation with
 * the package: hovering sets `isHovered`, and a click fires `clickTrigger`.
 */
export function sendPointer(kind, x, y) {
  if (!preview) return;
  const { width, height } = state.doc.artboard;
  const over = kind !== 1 && x >= 0 && y >= 0 && x <= width && y <= height;
  preview.instance.pointer(kind, x, y);
  const host = hostInputs();
  if (over !== preview.hovered && host.includes("isHovered")) preview.instance.setBool("isHovered", over);
  if (kind === 2 && over && host.includes("clickTrigger")) preview.instance.fire("clickTrigger");
  preview.hovered = over;
  invalidate("time");
}

/** Makes the document of the moment the one that undo ends at. */
export function forgetHistory() {
  [past, future] = [[], []];
  invalidate();
}

export function start() {
  open(state.doc, json);
}
