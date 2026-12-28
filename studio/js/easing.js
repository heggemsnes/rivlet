// The selected keyframe: when it is, its value, and how it moves towards the next one.
import { drag, h } from "./dom.js";
import { easeAt } from "./engine.js";
import { clamp, keyAt, moveKey, partsOf, PROPERTIES, round, tidy, trackOf } from "./model.js";
import * as store from "./store.js";
import { colorField, iconButton, numberField, segmented, textArea } from "./ui.js";

const { state } = store;

const PRESETS = [
  ["easeOut", "Ease out", [0.22, 1, 0.36, 1]],
  ["easeInOut", "Ease in-out", [0.65, 0, 0.35, 1]],
  ["easeIn", "Ease in", [0.64, 0, 0.78, 0]],
  ["backOut", "Back out", [0.34, 1.56, 0.64, 1]],
];
const START = {
  linear: undefined,
  hold: "hold",
  bezier: { cubicBezier: PRESETS[1][2] },
  spring: { spring: { stiffness: 200, damping: 15 } },
};
const kindOf = (ease) => (ease === "hold" ? "hold" : ease?.cubicBezier ? "bezier" : ease?.spring ? "spring" : "linear");

// The graph: the unit square with room over and under it for curves that swing past.
const [W, H, LEFT, TOP, SIDE_X, SIDE_Y] = [240, 124, 12, 32, 216, 60];
const gx = (p) => LEFT + p * SIDE_X;
const gy = (v) => TOP + (1 - v) * SIDE_Y;

/** `at` is the selected keyframe, or null. */
export function easePanel(timeline, at) {
  const track = at && trackOf(timeline, at.nodeId, at.property);
  const key = track && keyAt(track, at.t);
  // Always there, so that choosing a keyframe does not move the timeline under the pointer.
  if (!key) return h("aside.ease", { key: "ease", "aria-label": "Keyframe" }, h("header", {}, h("h3", "Keyframe")), h("p.empty", "Choose a keyframe to set its value and easing. Double-click in a row to add one."));
  const next = track.keyframes[track.keyframes.indexOf(key) + 1];
  const p = PROPERTIES[at.property];

  const edit = (label, recipe, gesture) =>
    store.change(label, (doc) => {
      const line = doc.timelines.find((t) => t.id === state.timelineId);
      return recipe(keyAt(trackOf(line, at.nodeId, at.property), at.t), line);
    }, gesture);
  const setEase = (ease, gesture) => edit("Easing", (k) => {
    if (ease === undefined) delete k.ease;
    else k.ease = ease;
  }, gesture);
  const setTime = (t, gesture) => {
    if (edit("Move keyframe", (_k, line) => moveKey(line, at.nodeId, at.property, at.t, t), gesture)) store.selectKey({ ...at, t });
  };
  const setValue = (v, gesture) => edit("Keyframe value", (k) => { k.value = tidy(at.property, v); }, gesture);

  const kind = kindOf(key.ease);
  return h("aside.ease", { key: "ease", "aria-label": "Keyframe" },
    h("header", {}, h("h3", `${p.label} keyframe`), iconButton("trash", "Delete keyframe", { onclick: store.removeSelected })),
    h("div.pair", {},
      numberField({ label: "T", title: "Keyframe time in ms", value: key.t, unit: " ms", digits: 0, min: 0, max: timeline.durationMs, step: 10, onset: setTime, "data-field": "key-time" }),
      p.color || p.text ? null : numberField({ label: "V", title: "Keyframe value", value: key.value, step: p.step, digits: p.digits, min: p.min, max: p.max, onset: setValue, "data-field": "key-value" })),
    p.color && colorField({ label: "Keyframe", value: key.value, onset: setValue }),
    p.text && textArea("Keyframe path data", key.value, setValue, { key: "path", "data-field": "key-path" }),
    p.text && next && partsOf(key.value) !== partsOf(next.value) && h("p.empty", { key: "parts" }, `This shape has ${partsOf(key.value)} parts and the next has ${partsOf(next.value)}, so it changes at once instead of morphing.`),
    next
      ? [
          segmented("Easing", [["linear", "Linear"], ["hold", "Hold"], ["bezier", "Bézier"], ["spring", "Spring"]], kind, (k) => { if (k !== kind) setEase(START[k]); }, { key: "kind" }),
          graph(key.ease, next.t - key.t, setEase),
          h("div.presets", { key: "presets" }, PRESETS.map(([id, label, curve]) =>
            h("button", { key: id, type: "button", "data-preset": id, "aria-pressed": String(String(key.ease?.cubicBezier) === String(curve)), onclick: () => setEase({ cubicBezier: [...curve] }) }, label))),
          kind === "bezier" && h("div.pair.wide", { key: "numbers" }, ["X1", "Y1", "X2", "Y2"].map((label, i) =>
            numberField({
              key: label, label, title: `Bézier ${label}`, value: key.ease.cubicBezier[i], step: 0.01, min: i % 2 ? -10 : 0, max: i % 2 ? 10 : 1,
              onset: (v, g) => setEase({ cubicBezier: key.ease.cubicBezier.with(i, v) }, g),
            }))),
          kind === "spring" && [["stiffness", 10, 800, 5], ["damping", 1, 60, 0.5]].map(([field, min, max, step]) =>
            h("div.slider", { key: field },
              h("span.label", field[0].toUpperCase() + field.slice(1)),
              h("input", {
                type: "range", min, max, step, value: key.ease.spring[field], "aria-label": field, "data-field": field, style: `--part: ${clamp((key.ease.spring[field] - min) / (max - min), 0, 1)}`,
                oninput: (e) => setEase({ spring: { ...key.ease.spring, [field]: Number(e.target.value) } }, (e.target.gesture ??= {})),
                onchange: (e) => { e.target.gesture = null; },
              }),
              numberField({ label: "", title: field, value: key.ease.spring[field], step, min: field === "damping" ? 0 : 1, onset: (v, g) => setEase({ spring: { ...key.ease.spring, [field]: v } }, g) }))),
        ]
      : h("p.empty", { key: "last" }, "The last keyframe of a track. Easing belongs to the way from one keyframe to the next."));
}

function graph(ease, duration, setEase) {
  const curve = Array.from({ length: 81 }, (_, i) => `${round(gx(i / 80), 1)} ${round(clamp(gy(easeAt(ease, i / 80, duration)), 2, H - 2), 1)}`);
  const bezier = ease?.cubicBezier;
  const hand = (i) => {
    const [x, y] = [bezier[i * 2], bezier[i * 2 + 1]];
    const [cx, cy] = [gx(x), clamp(gy(y), 6, H - 6)];
    return h("g", { key: i },
      h("line", { x1: gx(i), y1: gy(i), x2: cx, y2: cy }),
      h("circle.hand", { cx, cy, r: 4.5 }),
      h("circle.grip", {
        cx, cy, r: 12, "data-hand": i + 1,
        onpointerdown: (e) => {
          e.preventDefault();
          e.stopPropagation();
          const gesture = {};
          const box = e.target.ownerSVGElement.getBoundingClientRect();
          const size = box.width / W;
          drag(e, {
            cursor: "grabbing",
            move: (dx, dy) => {
              const values = bezier.with(i * 2, round(clamp(x + dx / size / SIDE_X, 0, 1))).with(i * 2 + 1, round(clamp(y - dy / size / SIDE_Y, -10, 10)));
              setEase({ cubicBezier: values }, gesture);
            },
          });
        },
      }));
  };
  return h("svg.graph", { key: "graph", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Easing curve" },
    h("path.frame", { d: `M${gx(0)} ${gy(0)}H${gx(1)}M${gx(0)} ${gy(1)}H${gx(1)}` }),
    h("path.curve", { d: ease === "hold" ? `M${gx(0)} ${gy(0)}H${gx(1)}V${gy(1)}` : `M${curve.join("L")}` }),
    bezier && [hand(0), hand(1)]);
}
