// The bottom panel's first tab: the dope sheet, with one row for each property that moves.
import { drag, h, render } from "./dom.js";
import { easePanel } from "./easing.js";
import { clamp, keyAt, moveKey, newTimeline, PROPERTIES, putKey, trackGroups, trackOf } from "./model.js";
import * as store from "./store.js";
import { diamond, icon, iconButton, numberField, segmented, select, textField } from "./ui.js";

const { state } = store;
/** Space before 0 and after the end, so that keyframes there can be grabbed. */
const PAD = 16;
const LABELS = 236;
/** The width of the keyframe panel, as in style.css. */
const EASE = 264;
const SNAP = 10;
const STEPS = [10, 20, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000, 30000, 60000];

const body = document.getElementById("timeline");
const bar = document.getElementById("transport");
let room = 800;
let zoom = 1;
let renaming = false;

export function startTimeline() {
  new ResizeObserver(() => {
    room = Math.max(200, body.clientWidth - LABELS - EASE);
    store.invalidate();
  }).observe(body);
  body.addEventListener("wheel", (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const sheet = body.querySelector(".sheet");
    const x = e.clientX - sheet.getBoundingClientRect().left - LABELS;
    const t = toTime(x + sheet.scrollLeft);
    zoom = clamp(zoom * Math.exp(-e.deltaY * 0.01), 1, 30);
    drawTimeline();
    // What is under the pointer stays there.
    sheet.scrollLeft = toX(t) - x;
  }, { passive: false });
}

const length = () => store.currentTimeline()?.durationMs ?? 1000;
const scale = () => (room * zoom - 2 * PAD) / length();
const toX = (t) => PAD + t * scale();
const toTime = (x) => clamp((x - PAD) / scale(), 0, length());

// ── The bar over it ─────────────────────────────────────────────────────────────────────────────

const editTimeline = (label, recipe, gesture) => store.change(label, (doc) => recipe(doc.timelines.find((t) => t.id === state.timelineId), doc), gesture);

export function drawTransport() {
  const timeline = store.currentTimeline();
  const all = state.doc.timelines ?? [];
  render(bar, state.tab === "timeline" && [
    h("div.cluster", { key: "play" },
      iconButton("start", "Go to the start (Home)", { onclick: () => store.setTime(0) }),
      iconButton("previous", "Previous keyframe (,)", { onclick: () => stepKey(-1) }),
      iconButton(state.playing ? "pause" : "play", state.playing ? "Pause (Space)" : "Play (Space)", { id: "play", class: "play", "aria-pressed": String(state.playing), disabled: !timeline || state.mode !== "edit", onclick: () => store.play() }),
      iconButton("next", "Next keyframe (.)", { onclick: () => stepKey(1) }),
      h("output.time", { id: "time", title: "Playhead" }, `${Math.round(state.time)}`, h("small", ` / ${Math.round(length())} ms`)),
      segmented("Playback speed", [[0.5, "0.5×"], [1, "1×"], [2, "2×"]], state.speed, (v) => { state.speed = v; store.invalidate(); })),
    h("div.cluster", { key: "which" },
      timeline && (renaming
        ? textField("Timeline name", timeline.name ?? timeline.id, (name) => editTimeline("Rename timeline", (t) => { t.name = name; }), {
            key: "rename", ref: (el) => requestAnimationFrame(() => el.select()), onblur: () => { renaming = false; store.invalidate(); },
          })
        : select("Timeline", all.map((t) => [t.id, t.name ?? t.id]), state.timelineId, store.setTimeline, { key: "select", id: "timeline-select" })),
      h("button.quiet", { type: "button", id: "new-timeline", onclick: addTimeline }, icon("plus"), "New"),
      timeline && h("button.quiet", { key: "name", type: "button", onclick: () => { renaming = true; store.invalidate(); } }, "Rename"),
      timeline && iconButton("trash", "Delete timeline", { onclick: removeTimeline })),
    timeline && h("div.cluster", { key: "length" },
      numberField({ label: "Length", title: "Duration in ms", value: timeline.durationMs, unit: " ms", step: 10, digits: 0, min: 10, onset: (v, g) => editTimeline("Duration", (t) => { t.durationMs = v; }, g), "data-field": "duration" }),
      segmented("Loop", [["once", "Once"], ["loop", "Loop"], ["pingpong", "Ping-pong"]], timeline.loop ?? "once", (v) => editTimeline("Loop", (t) => { t.loop = v; }))),
  ]);
}

function addTimeline() {
  let id;
  const made = store.change("New timeline", (doc) => {
    const t = newTimeline(doc, `Timeline ${(doc.timelines?.length ?? 0) + 1}`);
    (doc.timelines ??= []).push(t);
    id = t.id;
  });
  if (made) store.setTimeline(id);
}

function removeTimeline() {
  const id = state.timelineId;
  store.change("Delete timeline", (doc) => {
    doc.timelines = doc.timelines.filter((t) => t.id !== id);
    for (const s of doc.stateMachine?.states ?? []) if (s.timelineId === id) delete s.timelineId;
  });
}

/** Moves the playhead to the nearest keyframe before or after it, of the selected layer if that moves. */
export function stepKey(way) {
  const tracks = store.currentTimeline()?.tracks ?? [];
  const own = tracks.filter((t) => t.nodeId === state.selected);
  const times = (own.length ? own : tracks).flatMap((t) => t.keyframes.map((k) => k.t)).sort((a, b) => a - b);
  const next = way > 0 ? times.find((t) => t > state.time + 0.5) : times.findLast((t) => t < state.time - 0.5);
  if (next !== undefined) store.setTime(next);
}

// ── The sheet ───────────────────────────────────────────────────────────────────────────────────

export function drawTimeline() {
  if (state.tab !== "timeline") return;
  const timeline = store.currentTimeline();
  if (!timeline) {
    render(body, h("p.empty.middle", { key: "none" }, "This document has no timelines. Add one to start animating."));
    return;
  }
  const groups = trackGroups(state.doc, timeline);
  render(body,
    h("div.sheet", { key: "sheet", style: `--labels: ${LABELS}px; --lane: ${room * zoom}px`, onpointerdown, ondblclick },
      h("div.ruler", {}, h("div.corner", `${timeline.tracks.length} ${timeline.tracks.length === 1 ? "track" : "tracks"}`), h("div.lane", { "data-lane": "ruler" }, ruler(), h("b", { key: "head", id: "playhead-grip" }))),
      groups.map(({ node, tracks }) => [
        h("div.row.of-node", { key: node.id, "aria-selected": String(node.id === state.selected) },
          h("button.row-label", { type: "button", onclick: () => store.select(node.id) }, icon(node.type), h("span", node.name ?? node.id)),
          h("div.lane", { "data-lane": "node" }, [...new Set(tracks.flatMap((t) => t.keyframes.map((k) => k.t)))].map((t) => h("i.dot", { key: t, style: `left: ${toX(t)}px` })))),
        tracks.map((track) => trackRow(track)),
      ]),
      !groups.length && h("p.empty", { key: "empty" }, "Nothing moves yet. Select a layer, move the playhead, and press the diamond next to a property. With Auto-Key on, every change becomes a keyframe."),
      h("div.playhead", { key: "playhead", id: "playhead" })),
    easePanel(timeline, state.key));
  drawPlayhead();
}

function trackRow(track) {
  const { nodeId, property, keyframes } = track;
  const chosen = (k) => state.key?.nodeId === nodeId && state.key.property === property && Math.abs(state.key.t - k.t) < 0.5;
  return h("div.row", { key: `${nodeId} ${property}`, "data-node": nodeId, "data-track": property },
    h("div.row-label", {}, h("span", PROPERTIES[property].label)),
    h("div.lane", { "data-lane": "track" },
      keyframes.slice(1).map((k, i) => {
        const from = keyframes[i];
        return h("i.span", { key: `s${i}`, class: from.ease === "hold" ? "hold" : "", style: `left: ${toX(from.t)}px; width: ${(k.t - from.t) * scale()}px` });
      }),
      keyframes.map((k, i) =>
        h("button.key", {
          key: i, type: "button", "data-t": k.t, "aria-pressed": String(chosen(k)), style: `left: ${toX(k.t)}px`,
          "aria-label": `${PROPERTIES[property].label} keyframe at ${k.t} ms`, title: `${k.t} ms: ${String(k.value).slice(0, 80)}`,
          // The mouse is handled by the sheet. This is for the keyboard.
          onclick: (e) => { if (e.detail === 0) pickKey(nodeId, property, k.t); },
        }, diamond()))));
}

function ruler() {
  const step = STEPS.find((s) => s * scale() >= 64) ?? STEPS.at(-1);
  const ticks = [];
  for (let t = 0; t <= length() + 0.001; t += step / 5) {
    const main = Math.round(t / (step / 5)) % 5 === 0;
    ticks.push(h("i", { key: t, class: main ? "main" : "", style: `left: ${toX(t)}px` }, main && h("span", String(t))));
  }
  return ticks;
}

/** The only part that changes while a timeline plays, so it is set by itself. */
export function drawPlayhead() {
  const line = document.getElementById("playhead");
  if (!line) return;
  const x = Math.round(toX(state.time));
  line.style.left = `${LABELS + x}px`;
  document.getElementById("playhead-grip").style.left = `${x}px`;
}

// ── The mouse ───────────────────────────────────────────────────────────────────────────────────

function pickKey(nodeId, property, t) {
  store.selectKey({ nodeId, property, t });
  store.setTime(t);
}

const timeAt = (event) => {
  const sheet = body.querySelector(".sheet");
  return toTime(event.clientX - sheet.getBoundingClientRect().left - LABELS + sheet.scrollLeft);
};

/** Near a keyframe the playhead goes right to it. Alt turns that off. */
function snapped(event) {
  const t = timeAt(event);
  if (event.altKey) return t;
  const times = [0, length(), ...store.currentTimeline().tracks.flatMap((k) => k.keyframes.map((f) => f.t))];
  const near = times.reduce((best, k) => (Math.abs(k - t) < Math.abs(best - t) ? k : best));
  return Math.abs(near - t) * scale() < 5 ? near : t;
}

function onpointerdown(event) {
  const lane = event.target.closest(".lane");
  if (event.button !== 0 || !lane) return;
  event.preventDefault();
  document.activeElement?.blur?.();
  const dot = event.target.closest(".key");
  if (dot) return dragKey(event, dot);
  if (state.playing) store.play(false);
  if (state.key) store.selectKey(null);
  store.setTime(snapped(event));
  drag(event, { cursor: "ew-resize", move: (_dx, _dy, e) => store.setTime(snapped(e)) });
}

function dragKey(event, dot) {
  const { node: nodeId, track: property } = dot.closest(".row").dataset;
  const from = Number(dot.dataset.t);
  const gesture = {};
  let now = from;
  store.selectKey({ nodeId, property, t: from });
  drag(event, {
    threshold: 3,
    cursor: "ew-resize",
    move: (dx, _dy, e) => {
      const free = clamp(from + dx / scale(), 0, length());
      const to = e.altKey ? Math.round(free) : clamp(Math.round(free / SNAP) * SNAP, 0, length());
      if (to === now) return;
      const moved = store.change("Move keyframe", (doc) => moveKey(doc.timelines.find((t) => t.id === state.timelineId), nodeId, property, now, to), gesture);
      if (!moved) return;
      now = to;
      store.selectKey({ nodeId, property, t: to });
    },
    end: (moved) => { if (!moved) store.setTime(from); },
  });
}

/** A double click in a row adds a keyframe with the value that the curve has there. */
function ondblclick(event) {
  const row = event.target.closest("[data-track]");
  if (!row || event.target.closest(".key") || !event.target.closest(".lane")) return;
  const { node: nodeId, track: property } = row.dataset;
  store.setTime(timeAt(event));
  const value = store.values(nodeId)[property];
  const t = state.time;
  store.change("Add keyframe", (doc) => {
    const timeline = doc.timelines.find((l) => l.id === state.timelineId);
    if (keyAt(trackOf(timeline, nodeId, property), t)) return false;
    putKey(timeline, nodeId, property, t, value);
  });
  pickKey(nodeId, property, t);
}
