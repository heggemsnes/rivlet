// The right panel: the artboard, or everything about the selected node.
import { h, render } from "./dom.js";
import { changeId } from "./layers.js";
import { boxOf, clipOf, forgetProperties, kindOfPaint, newClip, newGradient, PROPERTIES, STROKE_PROPERTIES } from "./model.js";
import * as store from "./store.js";
import { colorField, icon, iconButton, keyButton, numberField, segmented, select, textArea, textField } from "./ui.js";

const { state } = store;
const panel = document.getElementById("inspector");

const GEOMETRY = {
  rect: [["x", "X"], ["y", "Y"], ["w", "W"], ["h", "H"], ["rx", "RX"], ["ry", "RY"]],
  circle: [["cx", "CX"], ["cy", "CY"], ["r", "R"]],
  ellipse: [["cx", "CX"], ["cy", "CY"], ["rx", "RX"], ["ry", "RY"]],
};
const SIZES = new Set(["w", "h", "r", "rx", "ry"]);
const RULES = [["nonzero", "Non-zero"], ["evenodd", "Even-odd"]];

export function drawInspector() {
  const node = store.selectedNode();
  render(panel, node ? nodePanel(node) : artboardPanel());
}

const section = (title, action, ...content) => h("section", { key: title }, h("header", {}, h("h3", title), action), ...content);

// ── The artboard ────────────────────────────────────────────────────────────────────────────────

function artboardPanel() {
  const { artboard } = state.doc;
  const set = (field) => (v, gesture) => store.change("Artboard", (doc) => { doc.artboard[field] = v; }, gesture);
  return h("div", { key: "artboard" },
    h("header.title", {}, h("h2", "Artboard")),
    section("Size", null, h("div.pair", {},
      numberField({ label: "W", title: "Width", value: artboard.width, min: 1, onset: set("width"), "data-field": "width" }),
      numberField({ label: "H", title: "Height", value: artboard.height, min: 1, onset: set("height"), "data-field": "height" }))),
    section("Background",
      artboard.background
        ? iconButton("cross", "Remove background", { onclick: () => store.change("Background", (doc) => { delete doc.artboard.background; }) })
        : iconButton("plus", "Add background", { onclick: () => set("background")("#ffffff") }),
      artboard.background ? colorField({ label: "Background", value: artboard.background, onset: set("background") }) : h("p.empty", "None. The page shows through.")),
    state.doc.components?.length > 0 && section("Components", null, state.doc.components.map(({ id, name, nodes }) =>
      h("div.component", { key: id }, icon("instance"), h("span", name ?? id), h("small", nodes.length === 1 ? "1 layer" : `${nodes.length} layers`),
        iconButton("plus", `Add an instance of ${name ?? id}`, { "data-component": id, onclick: () => store.addInstance(id) })))),
    h("p.hint", "Select a layer to edit it."));
}

// ── A node ──────────────────────────────────────────────────────────────────────────────────────

function nodePanel(node) {
  const { id, type } = node;
  const now = store.values(id);
  // These two draw what is inside them, and have no paint of their own.
  const holds = type === "group" || type === "instance";
  return h("div", { key: id },
    h("header.title", {}, icon(type), h("h2", node.name ?? id), h("span.kind", type)),
    h("label.line", {}, h("span", "Id"), textField("Id", id, (text) => changeId(id, text), { "data-field": "id" })),
    transform(node, now),
    GEOMETRY[type] && geometry(node),
    type === "path" && outline(node, now),
    type === "instance" && instance(node),
    section("Opacity", null, slider(id, "opacity", now)),
    !holds && fill(node, now),
    !holds && stroke(node, now),
    clip(node),
    !holds && node.stroke && section("Trim path", null, ["trimStart", "trimEnd", "trimOffset"].map((p) => slider(id, p, now))));
}

const setter = (id, property) => (v, gesture) => store.setValues(id, { [property]: v }, gesture, PROPERTIES[property].label);

function animated(id, property, now, label) {
  const p = PROPERTIES[property];
  return h("div.keyed", { key: property, "data-property": property },
    numberField({ label, title: p.label, value: now[property], step: p.step, digits: p.digits, min: p.min, max: p.max, unit: p.unit, onset: setter(id, property) }),
    keyButton(id, property, p.label));
}

function slider(id, property, now) {
  const p = PROPERTIES[property];
  const set = setter(id, property);
  const label = property === "opacity" ? "" : p.label.replace("Trim ", "");
  return h("div.slider.keyed", { key: property, "data-property": property },
    label && h("span.label", label),
    h("input", {
      type: "range", min: 0, max: 1, step: 0.01, value: now[property], "aria-label": p.label, style: `--part: ${Math.min(1, Math.max(0, now[property]))}`,
      oninput: (e) => set(Number(e.target.value), (e.target.gesture ??= {})),
      onchange: (e) => { e.target.gesture = null; },
    }),
    numberField({ label: "", title: p.label, value: now[property], step: p.step, digits: p.digits, min: p.min, max: p.max, onset: set }),
    keyButton(id, property, p.label));
}

function transform(node, now) {
  const { id } = node;
  const { pivotX = 0, pivotY = 0, skewX = 0 } = node.transform ?? {};
  const box = store.bounds().get(id)?.local;
  const centre = () => store.setPivot(id, (box[0] + box[2]) / 2, (box[1] + box[3]) / 2);
  return section("Transform", null,
    h("div.pair", {}, animated(id, "x", now, "X"), animated(id, "y", now, "Y")),
    h("div.pair", {}, animated(id, "scaleX", now, "SX"), animated(id, "scaleY", now, "SY")),
    h("div.pair", {}, animated(id, "rotation", now, "R"), skewX !== 0 && h("div.keyed", {},
      numberField({ label: "SK", title: "Skew X", value: skewX, unit: "°", onset: (v, g) => store.editNode(id, "Skew", (n) => { n.transform.skewX = v; }, g) }), h("span.key-space"))),
    h("div.pair", {},
      h("div.keyed", { "data-property": "pivotX" }, numberField({ label: "PX", title: "Pivot X", value: pivotX, onset: (v, g) => store.setPivot(id, v, pivotY, g) }), h("span.key-space")),
      h("div.keyed", { "data-property": "pivotY" }, numberField({ label: "PY", title: "Pivot Y", value: pivotY, onset: (v, g) => store.setPivot(id, pivotX, v, g) }),
        iconButton("centre", "Centre the pivot", { disabled: !box, onclick: centre }))));
}

const shapeFields = (type, shape, edit) => h("div.pair.wide", { key: type }, GEOMETRY[type].map(([field, label]) =>
  numberField({
    key: field, label, title: `${type} ${field}`, value: shape[field] ?? 0, min: SIZES.has(field) ? 0 : undefined, "data-field": field,
    onset: (v, g) => edit((s) => { s[field] = v; }, g),
  })));

const geometry = (node) => section("Shape", null, shapeFields(node.type, node, (recipe, g) => store.editNode(node.id, "Shape", recipe, g)));

/** Path data can have keyframes, and then the shape turns from one into the next. */
function outline(node, now) {
  return section("Shape", null, h("div.keyed.tall", { "data-property": "d" },
    textArea("Path data", now.d, (d) => store.setValues(node.id, { d }, null, "Shape"), { "data-field": "d" }),
    keyButton(node.id, "d", "Path")));
}

function instance(node) {
  const { id, componentId } = node;
  const { components } = state.doc;
  const timelines = components.find((c) => c.id === componentId).timelines ?? [];
  const edit = (recipe, gesture) => store.editNode(id, "Instance", recipe, gesture);
  return section("Component", null,
    h("label.line", {}, h("span", "Of"), select("Component", components.map((c) => [c.id, c.name ?? c.id]), componentId, (v) => edit((n) => {
      n.componentId = v;
      // It belongs to the component that it had.
      delete n.timelineId;
    }), { "data-field": "componentId" })),
    timelines.length > 0 && h("label.line", { key: "timeline" }, h("span", "Plays"), select("Timeline", timelines.map((t) => [t.id, t.name ?? t.id]), node.timelineId ?? timelines[0].id, (v) => edit((n) => { n.timelineId = v; }), { "data-field": "timelineId" })),
    // Also without a timeline: the clock goes on to the instances inside it.
    h("div.pair.wide", { key: "clock" },
      numberField({ label: "Start", title: "How far into its own time it starts, in ms", value: node.timeOffsetMs ?? 0, step: 10, digits: 0, unit: " ms", "data-field": "timeOffsetMs", onset: (v, g) => edit((n) => { n.timeOffsetMs = v; }, g) }),
      numberField({ label: "Speed", title: "Speed", value: node.speed ?? 1, step: 0.05, min: 0, unit: "×", "data-field": "speed", onset: (v, g) => edit((n) => { n.speed = v; }, g) })));
}

// ── Clip path ───────────────────────────────────────────────────────────────────────────────────

function clip(node) {
  const { id } = node;
  const now = clipOf(node);
  const box = (now && boxOf(now)) ?? store.bounds().get(id)?.local ?? [0, 0, state.doc.artboard.width, state.doc.artboard.height];
  const set = (value) => store.editNode(id, "Clip path", (n) => { n.clipPath = value; });
  if (!now) return section("Clip path", iconButton("plus", "Add clip path", { "data-clip": "add", onclick: () => set(newClip("rect", box)) }));
  const edit = (recipe, gesture) => store.editNode(id, "Clip path", (n) => {
    n.clipPath = clipOf(n);
    recipe(n.clipPath);
  }, gesture);
  const change = (type) => { if (type !== now.type) set({ ...newClip(type, box), ...(now.fillRule && { fillRule: now.fillRule }) }); };
  return section("Clip path", iconButton("cross", "Remove clip path", { "data-clip": "remove", onclick: () => store.editNode(id, "Remove clip path", (n) => { delete n.clipPath; }) }),
    segmented("Clip shape", [["rect", "Rect"], ["circle", "Circle"], ["ellipse", "Ellipse"], ["path", "Path"]], now.type, change, { "data-field": "clip-kind" }),
    now.type === "path"
      ? textArea("Clip path data", now.d, (d) => edit((c) => { c.d = d; }), { key: "path", "data-field": "clip-d" })
      : h("div", { key: "shape", "data-field": "clip-shape" }, shapeFields(now.type, now, edit)),
    now.type === "path" && h("label.line", { key: "rule" }, h("span", "Rule"), segmented("Clip rule", RULES, now.fillRule ?? "nonzero", (v) => edit((c) => { c.fillRule = v; }))));
}

// ── Paint ───────────────────────────────────────────────────────────────────────────────────────

const boxFor = (node) => store.bounds().get(node.id)?.local ?? [0, 0, 100, 100];

/** Two stops from one colour, or the stops that are there already. */
const stopsFrom = (paint, color) => paint?.stops ?? [{ offset: 0, color }, { offset: 1, color: color === "#ffb224" ? "#2f6bff" : "#ffb224" }];

function fill(node, now) {
  const kind = kindOfPaint(node.fill);
  return section("Fill", null,
    segmented("Fill kind", [["none", "None"], ["solid", "Solid"], ["linear", "Linear"], ["radial", "Radial"]], kind, (next) => setFill(node, next, now), { "data-field": "fill-kind" }),
    kind === "solid" && h("div.keyed", { key: "solid", "data-property": "fillColor" },
      colorField({ label: "Fill", value: now.fillColor, onset: setter(node.id, "fillColor") }), keyButton(node.id, "fillColor", "Fill")),
    typeof node.fill === "object" && node.fill && gradient(node, "Fill", (n) => n.fill),
    kind !== "none" && h("label.line", { key: "rule" }, h("span", "Rule"),
      segmented("Fill rule", RULES, node.fillRule ?? "nonzero", (v) => store.editNode(node.id, "Fill rule", (n) => { n.fillRule = v; }))));
}

function setFill(node, kind, now) {
  const before = kindOfPaint(node.fill);
  if (kind === before) return;
  const color = node.fill?.stops?.[0].color ?? (before === "solid" ? now.fillColor : "#2f6bff");
  let dropped = 0;
  store.editNode(node.id, "Fill", (n, doc) => {
    // Only a solid colour can be animated.
    if (kind !== "solid") dropped = forgetProperties(doc, n.id, ["fillColor"]);
    if (kind === "none") delete n.fill;
    else n.fill = kind === "solid" ? color : newGradient(kind, boxFor(node), stopsFrom(n.fill, color));
  });
  if (dropped) store.toast("The fill colour's keyframes were removed too. Undo brings them back.");
}

function setStrokePaint(node, kind, now) {
  const paint = node.stroke.gradient;
  if (kind === (paint ? kindOfPaint(paint) : "solid")) return;
  const color = paint?.stops[0].color ?? now.strokeColor;
  let dropped = 0;
  store.editNode(node.id, "Stroke", ({ id, stroke }, doc) => {
    if (kind !== "solid") dropped = forgetProperties(doc, id, ["strokeColor"]);
    delete stroke.color;
    delete stroke.gradient;
    if (kind === "solid") stroke.color = color;
    else stroke.gradient = newGradient(kind, boxFor(node), stopsFrom(paint, color));
  });
  if (dropped) store.toast("The stroke colour's keyframes were removed too. Undo brings them back.");
}

/** The fields of a gradient. `of` finds it in a node. */
function gradient(node, name, of) {
  const edit = (recipe, gesture) => store.editNode(node.id, "Gradient", (n) => recipe(of(n)), gesture);
  const paint = of(node);
  const { stops } = paint;
  const radial = paint.type === "radialGradient";
  const field = (f, value) => numberField({
    key: f, label: f.toUpperCase(), title: `${name} gradient ${f}`, value, min: f === "r" ? 0.01 : undefined, "data-field": f,
    onset: (v, g) => edit((p) => { p[f] = v; }, g),
  });
  return h("div.gradient", { key: paint.type, "data-gradient": name.toLowerCase() },
    radial
      ? [
          h("div.pair.three", { key: "circle" }, field("cx", paint.cx), field("cy", paint.cy), field("r", paint.r)),
          // The light is in the middle unless it is moved.
          h("div.pair.wide", { key: "focus" }, field("fx", paint.fx ?? paint.cx), field("fy", paint.fy ?? paint.cy)),
        ]
      : h("div.pair.wide", { key: "line" }, ["x1", "y1", "x2", "y2"].map((f) => field(f, paint[f]))),
    stops.map((s, i) => h("div.stop", { key: i },
      numberField({
        label: "", title: `Stop ${i + 1} position`, value: s.offset * 100, unit: "%", digits: 0, min: (stops[i - 1]?.offset ?? 0) * 100, max: (stops[i + 1]?.offset ?? 1) * 100,
        onset: (v, g) => edit((p) => { p.stops[i].offset = v / 100; }, g),
      }),
      colorField({ label: `Stop ${i + 1}`, value: s.color, onset: (v, g) => edit((p) => { p.stops[i].color = v; }, g) }),
      iconButton("cross", "Remove stop", { disabled: stops.length < 2, onclick: () => edit((p) => { p.stops.splice(i, 1); }) }))),
    h("button.add", { type: "button", onclick: () => edit((p) => { p.stops.push({ offset: 1, color: p.stops.at(-1).color }); }) }, icon("plus"), "Stop"));
}

function stroke(node, now) {
  const { id } = node;
  const edit = (field) => (v) => store.editNode(id, "Stroke", (n) => { n.stroke[field] = v; });
  if (!node.stroke) {
    return section("Stroke", iconButton("plus", "Add stroke", { onclick: () => store.editNode(id, "Add stroke", (n) => { n.stroke = { color: "#0b0426", width: 4 }; }) }));
  }
  const remove = () => {
    let dropped = 0;
    store.editNode(id, "Remove stroke", (n, doc) => {
      delete n.stroke;
      dropped = forgetProperties(doc, id, STROKE_PROPERTIES);
    });
    if (dropped) store.toast("The stroke's keyframes were removed too. Undo brings them back.");
  };
  const paint = node.stroke.gradient;
  return section("Stroke", iconButton("cross", "Remove stroke", { onclick: remove }),
    segmented("Stroke kind", [["solid", "Solid"], ["linear", "Linear"], ["radial", "Radial"]], paint ? kindOfPaint(paint) : "solid", (next) => setStrokePaint(node, next, now), { "data-field": "stroke-kind" }),
    paint && gradient(node, "Stroke", (n) => n.stroke.gradient),
    !paint && h("div.keyed", { key: "color", "data-property": "strokeColor" }, colorField({ label: "Stroke", value: now.strokeColor, onset: setter(id, "strokeColor") }), keyButton(id, "strokeColor", "Stroke")),
    h("div.line", { key: "width" }, h("span", "Width"), animated(id, "strokeWidth", now, "W")),
    h("div.line", { key: "cap" }, h("span", "Cap"), segmented("Cap", [["butt", "Butt"], ["round", "Round"], ["square", "Square"]], node.stroke.cap ?? "butt", edit("cap"))),
    h("div.line", { key: "join" }, h("span", "Join"), segmented("Join", [["miter", "Miter"], ["round", "Round"], ["bevel", "Bevel"]], node.stroke.join ?? "miter", edit("join"))));
}
