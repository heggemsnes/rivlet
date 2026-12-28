// Questions about a document and changes to it. A document is the plain object from a `.rivlet.json`
// file (see docs/format.md). Nothing here knows about the screen.

const inTransform = (field, fallback) => ({
  get: (n) => n.transform?.[field] ?? fallback,
  set: (n, v) => { (n.transform ??= {})[field] = v; },
});
const inStroke = (field, fallback) => ({
  stroke: true,
  get: (n) => n.stroke?.[field] ?? fallback,
  set: (n, v) => { n.stroke[field] = v; },
});

/** What a track can move: its label, how finely it is edited, and where the design keeps it. */
export const PROPERTIES = {
  x: { label: "X", step: 1, digits: 2, ...inTransform("x", 0) },
  y: { label: "Y", step: 1, digits: 2, ...inTransform("y", 0) },
  rotation: { label: "Rotation", step: 1, digits: 2, unit: "°", ...inTransform("rotation", 0) },
  scaleX: { label: "Scale X", step: 0.01, digits: 3, ...inTransform("scaleX", 1) },
  scaleY: { label: "Scale Y", step: 0.01, digits: 3, ...inTransform("scaleY", 1) },
  opacity: { label: "Opacity", step: 0.01, digits: 3, min: 0, max: 1, get: (n) => n.opacity ?? 1, set: (n, v) => { n.opacity = v; } },
  fillColor: { label: "Fill", color: true, get: (n) => (typeof n.fill === "string" ? n.fill : "transparent"), set: (n, v) => { n.fill = v; } },
  strokeColor: { label: "Stroke", color: true, ...inStroke("color", "#000000") },
  strokeWidth: { label: "Stroke width", step: 0.5, digits: 2, min: 0, ...inStroke("width", 1) },
  trimStart: { label: "Trim start", step: 0.01, digits: 3, ...inStroke("trimStart", 0) },
  trimEnd: { label: "Trim end", step: 0.01, digits: 3, ...inStroke("trimEnd", 1) },
  trimOffset: { label: "Trim offset", step: 0.01, digits: 3, ...inStroke("trimOffset", 0) },
  d: { label: "Path", text: true, get: (n) => n.d, set: (n, v) => { n.d = v; } },
};
const ORDER = Object.keys(PROPERTIES);

export const clone = (value) => structuredClone(value);
export const clamp = (v, low = -Infinity, high = Infinity) => Math.min(high, Math.max(low, v));
/** `+ 0` turns -0 into 0. */
export const round = (v, digits = 2) => Math.round(v * 10 ** digits) / 10 ** digits + 0;

/** The value as it is kept: within the property's limits and without noise in the last decimals. */
export function tidy(property, value) {
  const p = PROPERTIES[property];
  return p.color || p.text ? value : round(clamp(value, p.min, p.max), p.digits);
}

// ── Nodes ───────────────────────────────────────────────────────────────────────────────────────

const indexes = new WeakMap();

/** All nodes in drawing order, which is also how the engine numbers them. Documents are never changed in place. */
export function nodesOf(doc) {
  let index = indexes.get(doc);
  if (!index) {
    index = { list: [], byId: new Map() };
    const walk = (nodes, parent, depth) => {
      for (const node of nodes) {
        index.byId.set(node.id, index.list.length);
        index.list.push({ node, parent, depth });
        if (node.children) walk(node.children, node, depth + 1);
      }
    };
    walk(doc.nodes, null, 0);
    indexes.set(doc, index);
  }
  return index;
}

/** All nodes as the layer list shows them: the one in front first, and children under their group. */
export function layersOf(doc) {
  const { list, byId } = nodesOf(doc);
  const out = [];
  const walk = (nodes) => {
    for (const node of nodes.toReversed()) {
      out.push(list[byId.get(node.id)]);
      if (node.children) walk(node.children);
    }
  };
  walk(doc.nodes);
  return out;
}

/** Where a node is: `{ list, at, node, parent }`. Works on a document that is being changed. */
export function place(doc, id, list = doc.nodes, parent = null) {
  for (let at = 0; at < list.length; at++) {
    const node = list[at];
    if (node.id === id) return { list, at, node, parent };
    const below = node.children && place(doc, id, node.children, node);
    if (below) return below;
  }
  return null;
}

export const find = (doc, id) => place(doc, id)?.node ?? null;

export function descend(node, visit) {
  visit(node);
  for (const child of node.children ?? []) descend(child, visit);
}

const idsOf = (node) => {
  const ids = [];
  descend(node, (n) => ids.push(n.id));
  return ids;
};

/** `wanted`, or `wanted-2` and so on when it is taken. */
export function unique(wanted, taken) {
  if (!taken.has(wanted)) return wanted;
  const stem = wanted.replace(/-\d+$/, "");
  let n = 2;
  while (taken.has(`${stem}-${n}`)) n++;
  return `${stem}-${n}`;
}

function allIds(doc) {
  const ids = new Set();
  for (const n of doc.nodes) descend(n, (d) => ids.add(d.id));
  return ids;
}

/** Gives every node in the trees an id that is free in `doc`. Answers what each old one became. */
export function renumber(doc, nodes) {
  const taken = allIds(doc);
  const names = new Map();
  for (const node of nodes) {
    descend(node, (n) => {
      const id = unique(n.id, taken);
      taken.add(id);
      names.set(n.id, id);
      n.name ??= n.id;
      if (n.name === id) delete n.name;
      n.id = id;
    });
  }
  return names;
}

/** Puts nodes in the selected group, or right over the selected node, or on top of everything. */
export function insert(doc, nodes, besideId) {
  const spot = besideId && place(doc, besideId);
  if (spot?.node.type === "group") (spot.node.children ??= []).push(...nodes);
  else if (spot) spot.list.splice(spot.at + 1, 0, ...nodes);
  else doc.nodes.push(...nodes);
}

/** Drops the tracks and listeners of nodes that are gone, or of the properties in `only`. */
function forget(doc, ids, only) {
  const gone = new Set(ids);
  let count = 0;
  for (const t of doc.timelines ?? []) {
    const before = t.tracks.length;
    t.tracks = t.tracks.filter((k) => !gone.has(k.nodeId) || (only && !only.includes(k.property)));
    count += before - t.tracks.length;
  }
  const machine = doc.stateMachine;
  if (!only && machine?.listeners) machine.listeners = machine.listeners.filter((l) => !gone.has(l.targetNodeId));
  return count;
}

export const forgetProperties = (doc, id, properties) => forget(doc, [id], properties);
export const STROKE_PROPERTIES = ORDER.filter((p) => PROPERTIES[p].stroke);

export function removeNode(doc, id) {
  const spot = place(doc, id);
  if (!spot) return;
  spot.list.splice(spot.at, 1);
  forget(doc, idsOf(spot.node));
}

/** A copy right over the original, with copies of its movements. Answers its id. */
export function duplicate(doc, id) {
  const spot = place(doc, id);
  const copy = clone(spot.node);
  const names = renumber(doc, [copy]);
  spot.list.splice(spot.at + 1, 0, copy);
  for (const t of doc.timelines ?? []) {
    t.tracks.push(...t.tracks.filter((k) => names.has(k.nodeId)).map((k) => ({ ...clone(k), nodeId: names.get(k.nodeId) })));
  }
  return copy.id;
}

/** Changes the id and everything that points to it. */
export function renameId(doc, from, to) {
  find(doc, from).id = to;
  for (const t of doc.timelines ?? []) for (const k of t.tracks) if (k.nodeId === from) k.nodeId = to;
  for (const l of doc.stateMachine?.listeners ?? []) if (l.targetNodeId === from) l.targetNodeId = to;
}

/** Moves a node next to another or into a group. `where` is "over", "under" or "into". */
export function moveNode(doc, id, targetId, where) {
  const from = place(doc, id);
  if (id === targetId || idsOf(from.node).includes(targetId)) return false;
  from.list.splice(from.at, 1);
  const to = place(doc, targetId);
  if (where === "into") (to.node.children ??= []).push(from.node);
  else to.list.splice(where === "over" ? to.at + 1 : to.at, 0, from.node);
  return true;
}

/** One step up (towards the front) or down, out of the group at its edge. */
export function shift(doc, id, up) {
  const { list, at, node, parent } = place(doc, id);
  const to = at + (up ? 1 : -1);
  if (to >= 0 && to < list.length) {
    list.splice(at, 1);
    list.splice(to, 0, node);
    return true;
  }
  return parent ? moveNode(doc, id, parent.id, up ? "over" : "under") : false;
}

// ── Transforms ──────────────────────────────────────────────────────────────────────────────────

/** [a, b, c, d, e, f], as in SVG and Canvas. */
export const apply = ([a, b, c, d, e, f], x, y) => [a * x + c * y + e, b * x + d * y + f];
export const IDENTITY = [1, 0, 0, 1, 0, 0];

export function invert([a, b, c, d, e, f]) {
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) return null;
  const [ia, ib, ic, id] = [d / det, -b / det, -c / det, a / det];
  return [ia, ib, ic, id, -(ia * e + ic * f), -(ib * e + id * f)];
}

/** Rotation, skew and scale of a design, without the moves: [a, b, c, d, 0, 0]. */
export function linear({ rotation = 0, skewX = 0, scaleX = 1, scaleY = 1 } = {}) {
  const r = (rotation * Math.PI) / 180;
  const [sin, cos, tan] = [Math.sin(r), Math.cos(r), Math.tan((skewX * Math.PI) / 180)];
  return [cos * scaleX, sin * scaleX, (cos * tan - sin) * scaleY, (sin * tan + cos) * scaleY, 0, 0];
}

/** Moves the pivot and makes up for it in `x` and `y`, so that the drawing stays where it is. */
export function setPivot(node, pivotX, pivotY) {
  const t = (node.transform ??= {});
  const m = linear(t);
  const [oldX, oldY] = [t.pivotX ?? 0, t.pivotY ?? 0];
  const [ax, ay] = apply(m, pivotX - oldX, pivotY - oldY);
  const [dx, dy] = [ax - (pivotX - oldX), ay - (pivotY - oldY)];
  t.x = round((t.x ?? 0) + dx, 4);
  t.y = round((t.y ?? 0) + dy, 4);
  t.pivotX = pivotX;
  t.pivotY = pivotY;
  return [dx, dy];
}

// ── Paint and shapes ────────────────────────────────────────────────────────────────────────────

/** "none", "solid", "linear" or "radial". */
export const kindOfPaint = (paint) =>
  !paint || paint === "none" ? "none" : typeof paint === "string" ? "solid" : paint.type === "radialGradient" ? "radial" : "linear";

/** A gradient that fits the box [x0, y0, x1, y1]. */
export function newGradient(kind, [x0, y0, x1, y1], stops) {
  if (kind === "linear") return { type: "linearGradient", x1: round(x0), y1: round(y0), x2: round(x0), y2: round(y1), stops };
  // A gradient without a size is refused, and a line has none across.
  return { type: "radialGradient", cx: round((x0 + x1) / 2), cy: round((y0 + y1) / 2), r: Math.max(1, round(Math.max(x1 - x0, y1 - y0) / 2)), stops };
}

/** A node's clip as an object, also when it is only path data. */
export const clipOf = (node) => (typeof node.clipPath === "string" ? { type: "path", d: node.clipPath } : (node.clipPath ?? null));

/** The clip shape of one kind that fills the box [x0, y0, x1, y1]. */
export function newClip(type, [x0, y0, x1, y1]) {
  const [x, y, w, h] = [x0, y0, x1 - x0, y1 - y0].map((v) => round(v));
  const [cx, cy] = [round(x + w / 2), round(y + h / 2)];
  if (type === "rect") return { type, x, y, w, h };
  if (type === "circle") return { type, cx, cy, r: round(Math.min(w, h) / 2) };
  if (type === "ellipse") return { type, cx, cy, rx: round(w / 2), ry: round(h / 2) };
  return { type: "path", d: `M${x} ${y}H${round(x + w)}V${round(y + h)}H${x}Z` };
}

/** The box around a rect, circle or ellipse, or null for a path. */
export function boxOf({ type, x = 0, y = 0, w = 0, h = 0, cx = 0, cy = 0, r = 0, rx = r, ry = r }) {
  if (type === "rect") return [x, y, x + w, y + h];
  return type === "path" ? null : [cx - rx, cy - ry, cx + rx, cy + ry];
}

/** How many parts path data has. Only shapes with as many parts turn into each other. */
export const partsOf = (d) => d.match(/m/gi)?.length ?? 0;

// ── Timelines ───────────────────────────────────────────────────────────────────────────────────

/** Keyframes closer than this are at the same time. */
const SAME = 0.5;

export const timelineOf = (doc, id) => doc.timelines?.find((t) => t.id === id) ?? null;
export const trackOf = (timeline, nodeId, property) => timeline?.tracks.find((k) => k.nodeId === nodeId && k.property === property) ?? null;
export const keyAt = (track, t) => track?.keyframes.find((k) => Math.abs(k.t - t) < SAME) ?? null;

export function newTimeline(doc, name = "Timeline") {
  const taken = new Set((doc.timelines ?? []).map((t) => t.id));
  return { id: unique(slug(name) || "timeline", taken), name, durationMs: 1000, loop: "once", tracks: [] };
}

/** Sets the value at `t`, in the keyframe there or in a new one. Tracks stay in the order of the inspector. */
export function putKey(timeline, nodeId, property, t, value) {
  let track = trackOf(timeline, nodeId, property);
  if (!track) {
    track = { nodeId, property, keyframes: [] };
    timeline.tracks.push(track);
  }
  const key = keyAt(track, t);
  if (key) {
    key.value = value;
    return;
  }
  track.keyframes.push({ t, value });
  track.keyframes.sort((a, b) => a.t - b.t);
}

export function removeKey(timeline, nodeId, property, t) {
  const track = trackOf(timeline, nodeId, property);
  const key = keyAt(track, t);
  if (!key) return false;
  track.keyframes = track.keyframes.filter((k) => k !== key);
  if (!track.keyframes.length) timeline.tracks = timeline.tracks.filter((k) => k !== track);
  return true;
}

/** Moves a keyframe in time. Answers false when another one is there already. */
export function moveKey(timeline, nodeId, property, from, to) {
  const track = trackOf(timeline, nodeId, property);
  const key = keyAt(track, from);
  const there = keyAt(track, to);
  if (!key || (there && there !== key)) return false;
  key.t = to;
  track.keyframes.sort((a, b) => a.t - b.t);
  return true;
}

/** A timeline's tracks by node, in the order of the layers and of the inspector. */
export function trackGroups(doc, timeline) {
  const groups = new Map();
  for (const track of timeline.tracks) {
    if (!groups.has(track.nodeId)) groups.set(track.nodeId, []);
    groups.get(track.nodeId).push(track);
  }
  return layersOf(doc)
    .filter(({ node }) => groups.has(node.id))
    .map(({ node }) => ({ node, tracks: groups.get(node.id).sort((a, b) => ORDER.indexOf(a.property) - ORDER.indexOf(b.property)) }));
}

/** Where a clock that keeps running is in the timeline, as in the engine. */
export function localTime(timeline, clock) {
  const length = timeline.durationMs;
  if (timeline.loop === "loop") return clock % length;
  if (timeline.loop === "pingpong") return length - Math.abs((clock % (2 * length)) - length);
  return Math.min(clock, length);
}

// ── State machine ───────────────────────────────────────────────────────────────────────────────

/** The document's machine. A new one plays the first timeline, which is what happens without one. */
export function machineOf(doc) {
  const first = doc.timelines?.[0];
  const m = (doc.stateMachine ??= { initialState: "idle", states: [{ id: "idle", ...(first && { timelineId: first.id }) }] });
  m.inputs ??= [];
  m.transitions ??= [];
  m.listeners ??= [];
  return m;
}

export const OPS = {
  bool: [["eq", "is"], ["neq", "is not"]],
  number: [["eq", "="], ["neq", "≠"], ["gt", ">"], ["lt", "<"], ["gte", "≥"], ["lte", "≤"]],
  trigger: [["triggered", "fires"]],
};

/** A condition that fits the input, true to its kind. */
export function newCondition(input, value = input.type === "bool" ? true : 0) {
  if (input.type === "trigger") return { input: input.name, op: "triggered" };
  return { input: input.name, op: "eq", value };
}

export const ACTIONS = { bool: "setBool", number: "setNumber", trigger: "fireTrigger" };

export function newAction(input) {
  if (input.type === "trigger") return { fireTrigger: { input: input.name } };
  return { [ACTIONS[input.type]]: { input: input.name, value: input.type === "bool" ? true : 0 } };
}

/** `[kind, details]` of a listener's action. */
export const actionOf = (listener) => Object.entries(listener.action)[0];

export function renameInput(machine, from, to) {
  machine.inputs.find((i) => i.name === from).name = to;
  for (const t of machine.transitions) for (const c of t.conditions ?? []) if (c.input === from) c.input = to;
  for (const l of machine.listeners) if (actionOf(l)[1].input === from) actionOf(l)[1].input = to;
}

/** Changes the kind, and makes what uses the input fit it. */
export function retypeInput(machine, name, type) {
  const at = machine.inputs.findIndex((i) => i.name === name);
  const input = { name, type, ...(type === "bool" && { default: false }), ...(type === "number" && { default: 0 }) };
  machine.inputs[at] = input;
  for (const t of machine.transitions) t.conditions = t.conditions?.map((c) => (c.input === name ? newCondition(input) : c));
  for (const l of machine.listeners) if (actionOf(l)[1].input === name) l.action = newAction(input);
}

/** Also drops transitions that are left without anything to wait for: they would fire at once. */
export function removeInput(machine, name) {
  machine.inputs = machine.inputs.filter((i) => i.name !== name);
  machine.listeners = machine.listeners.filter((l) => actionOf(l)[1].input !== name);
  machine.transitions = machine.transitions.filter((t) => {
    const before = t.conditions?.length ?? 0;
    t.conditions = (t.conditions ?? []).filter((c) => c.input !== name);
    return t.conditions.length || t.conditions.length === before || typeof t.exitTime === "number";
  });
}

export function renameState(machine, from, to) {
  const state = machine.states.find((s) => s.id === from);
  // A name of its own stays. One that only repeats the id would be out of date.
  if (state.name === from) delete state.name;
  state.id = to;
  if (machine.initialState === from) machine.initialState = to;
  for (const t of machine.transitions) {
    if (t.from === from) t.from = to;
    if (t.to === from) t.to = to;
  }
}

export function removeState(machine, id) {
  machine.states = machine.states.filter((s) => s.id !== id);
  machine.transitions = machine.transitions.filter((t) => t.from !== id && t.to !== id);
  if (machine.initialState === id) machine.initialState = machine.states[0].id;
}

// ── Whole documents ─────────────────────────────────────────────────────────────────────────────

export function blank(name = "Untitled") {
  const doc = { version: 1, name, artboard: { width: 480, height: 480 }, nodes: [], timelines: [] };
  doc.timelines.push(newTimeline(doc, "Timeline 1"));
  return doc;
}

const LETTERS = { æ: "ae", ø: "o", å: "a", ß: "ss" };
export const slug = (text) =>
  text.toLowerCase().replace(/[æøåß]/g, (c) => LETTERS[c]).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** JSON with short objects and lists on one line, as in the demo files. */
export function format(value, indent = "") {
  const line = JSON.stringify(value);
  if (value === null || typeof value !== "object") return line;
  const inner = `${indent}  `;
  const flat = Object.values(value).every((v) => v === null || typeof v !== "object" || JSON.stringify(v).length < 60);
  if (flat && line.length + indent.length < 110) return line.replace(/("(?:[^"\\]|\\.)*")|([:,])/g, (all, text, mark) => text ?? `${mark} `);
  if (Array.isArray(value)) return `[\n${value.map((v) => inner + format(v, inner)).join(",\n")}\n${indent}]`;
  return `{\n${Object.entries(value).map(([k, v]) => `${inner}${JSON.stringify(k)}: ${format(v, inner)}`).join(",\n")}\n${indent}}`;
}
