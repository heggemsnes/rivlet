// The canvas: pan and zoom, and the handles that move, turn and scale the selected node.
import { drag, h, render } from "./dom.js";
import { apply, clamp, clipOf, IDENTITY, invert, linear, newClip, boxOf, nodesOf, round } from "./model.js";
import * as store from "./store.js";

const { state } = store;
const MARGIN = 48;
const ZOOM = [0.05, 64];
const BACKGROUNDS = [["dark", "Dark"], ["light", "Light"], ["checker", "Checker"]];

const $ = (id) => document.getElementById(id);
let canvas;
let overlay;
let area;
let ctx;
/** Where the artboard's corner is, in CSS pixels, and how large one of its pixels is. */
const view = { zoom: 1, x: 0, y: 0, fitted: true, background: "light" };
let hovered = null;
let spaceDown = false;
let panned = false;

export function startViewport() {
  [canvas, overlay, area] = [$("canvas"), $("handles"), $("viewport")];
  ctx = canvas.getContext("2d");
  const resize = () => {
    const density = devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(area.clientWidth * density));
    canvas.height = Math.max(1, Math.round(area.clientHeight * density));
    if (view.fitted) fit();
    // At once: setting the size has just cleared the canvas.
    else drawViewport();
  };
  new ResizeObserver(resize).observe(area);
  // Another screen, or the browser's own zoom, changes the density and maybe not the size.
  const watchDensity = () => matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener("change", () => {
    resize();
    watchDensity();
  }, { once: true });
  watchDensity();
  area.addEventListener("wheel", onWheel, { passive: false });
  // Safari has events of its own for a pinch on a trackpad.
  let pinched = 1;
  area.addEventListener("gesturestart", (e) => {
    e.preventDefault();
    pinched = 1;
  });
  area.addEventListener("gesturechange", (e) => {
    e.preventDefault();
    const box = area.getBoundingClientRect();
    zoomBy(e.scale / pinched, e.clientX - box.left, e.clientY - box.top);
    pinched = e.scale;
  });
  area.addEventListener("pointerdown", onDown);
  area.addEventListener("pointermove", onHover);
  area.addEventListener("pointerup", (e) => sendPointer(3, e));
  area.addEventListener("pointerleave", (e) => {
    sendPointer(1, e);
    if (hovered) store.invalidate("time");
    hovered = null;
  });
}

// ── Pan and zoom ────────────────────────────────────────────────────────────────────────────────

const boardAt = (event) => {
  const box = canvas.getBoundingClientRect();
  return [(event.clientX - box.left - view.x) / view.zoom, (event.clientY - box.top - view.y) / view.zoom];
};
const toScreen = ([x, y]) => [x * view.zoom + view.x, y * view.zoom + view.y];

export function fit() {
  const { width, height } = state.doc.artboard;
  const [w, h] = [area.clientWidth, area.clientHeight];
  view.zoom = clamp(Math.min((w - MARGIN * 2) / width, (h - MARGIN * 2) / height), ...ZOOM);
  view.x = Math.round((w - width * view.zoom) / 2);
  view.y = Math.round((h - height * view.zoom) / 2);
  view.fitted = true;
  drawViewport();
}

/** Zooms so that what is under the point stays there. Without a point that is the middle. */
export function zoomBy(factor, x = area.clientWidth / 2, y = area.clientHeight / 2) {
  const zoom = clamp(view.zoom * factor, ...ZOOM);
  view.x = x - ((x - view.x) * zoom) / view.zoom;
  view.y = y - ((y - view.y) * zoom) / view.zoom;
  Object.assign(view, { zoom, fitted: false });
  drawViewport();
}

function onWheel(event) {
  if (event.target.closest("#hud, #view-bar")) return;
  event.preventDefault();
  const box = area.getBoundingClientRect();
  // A pinch on a trackpad arrives as a wheel with Ctrl. A mouse wheel has large, whole steps.
  const mouse = event.deltaMode === 1 || (event.deltaX === 0 && Math.abs(event.deltaY) >= 100);
  if (event.ctrlKey || event.metaKey || mouse) {
    zoomBy(Math.exp(-event.deltaY * (mouse ? 0.0015 : 0.01)), event.clientX - box.left, event.clientY - box.top);
    return;
  }
  view.x -= event.deltaX;
  view.y -= event.deltaY;
  view.fitted = false;
  drawViewport();
}

/** Space is for panning while it is held. Answers whether it was used for that. */
export function holdSpace(down) {
  spaceDown = down;
  area.classList.toggle("can-pan", down);
  const used = panned;
  if (!down) panned = false;
  return used;
}

function pan(event) {
  event.preventDefault();
  panned = true;
  const [x, y] = [view.x, view.y];
  drag(event, {
    cursor: "grabbing",
    move: (dx, dy) => {
      Object.assign(view, { x: x + dx, y: y + dy, fitted: false });
      drawViewport();
    },
  });
}

// ── The pointer ─────────────────────────────────────────────────────────────────────────────────

function sendPointer(kind, event) {
  if (state.mode === "preview" && !event.target.closest?.("#hud, #view-bar")) store.sendPointer(kind, ...boardAt(event));
}

function onHover(event) {
  if (state.mode === "preview") {
    // The controls lie over the drawing, but they are not a part of it.
    if (event.target.closest("#hud, #view-bar")) store.sendPointer(1, 0, 0);
    else sendPointer(0, event);
    return;
  }
  const over = event.buttons || event.target.closest("#view-bar") ? null : store.pick(...boardAt(event));
  if (over === hovered) return;
  hovered = over;
  store.invalidate("time");
}

function onDown(event) {
  if (event.target.closest("#hud, #view-bar")) return;
  document.activeElement?.blur?.();
  if (event.button === 1 || (event.button === 0 && spaceDown)) return pan(event);
  if (event.button !== 0) return;
  if (state.mode === "preview") return sendPointer(2, event);
  event.preventDefault();
  hovered = null;
  const handle = event.target.dataset?.handle;
  if (handle) return handles[handle](event, handle);

  const at = boardAt(event);
  const under = store.pick(...at);
  // Inside the box of what is selected, a press may be the start of moving it. If it was only a
  // click, it selects what is there.
  if (state.selected && isInside(state.selected, at)) {
    moveNode(event, (moved) => { if (!moved && under !== state.selected) store.select(under); });
    return;
  }
  store.select(under);
  if (under) moveNode(event);
}

function isInside(id, [x, y]) {
  const b = store.bounds().get(id);
  const back = b?.local && invert(b.matrix);
  if (!back) return false;
  const [px, py] = apply(back, x, y);
  const [sx, sy] = [4 / view.zoom / Math.hypot(b.matrix[0], b.matrix[1]), 4 / view.zoom / Math.hypot(b.matrix[2], b.matrix[3])];
  return px >= b.local[0] - sx && px <= b.local[2] + sx && py >= b.local[1] - sy && py <= b.local[3] + sy;
}

// ── Moving, turning and scaling ─────────────────────────────────────────────────────────────────

/** What a gesture on the selected node starts from. */
function begin(event) {
  const id = state.selected;
  const spot = nodesOf(state.doc).list[nodesOf(state.doc).byId.get(id)];
  const box = store.bounds().get(id);
  const parent = (spot.parent && store.bounds().get(spot.parent.id)?.matrix) ?? IDENTITY;
  const back = invert(parent);
  if (!box || !back) return null;
  const inParent = (e) => apply(back, ...boardAt(e));
  return { id, node: spot.node, values: store.values(id), pivot: apply(back, ...box.pivot), start: inParent(event), inParent, gesture: {} };
}

function moveNode(event, end) {
  const from = begin(event);
  if (!from) return end?.(false);
  drag(event, {
    threshold: 3,
    move: (_dx, _dy, e) => {
      let [dx, dy] = from.inParent(e).map((v, i) => v - from.start[i]);
      if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
      store.setValues(from.id, { x: from.values.x + dx, y: from.values.y + dy }, from.gesture, "Move");
    },
    end,
  });
}

const handles = {
  rotate(event) {
    const from = begin(event);
    if (!from) return;
    const angle = ([x, y]) => (Math.atan2(y - from.pivot[1], x - from.pivot[0]) * 180) / Math.PI;
    let [before, turned] = [angle(from.start), 0];
    drag(event, {
      cursor: "grabbing",
      move: (_dx, _dy, e) => {
        const now = angle(from.inParent(e));
        // The short way from the last angle, so that several rounds add up.
        turned += ((now - before + 540) % 360) - 180;
        before = now;
        let rotation = from.values.rotation + turned;
        if (e.shiftKey) rotation = Math.round(rotation / 15) * 15;
        store.setValues(from.id, { rotation }, from.gesture, "Rotate");
      },
    });
  },

  scale(event) {
    const from = begin(event);
    if (!from) return;
    // The pointer in the node's own directions, before the scale.
    const back = invert(linear({ rotation: from.values.rotation, skewX: from.node.transform?.skewX }));
    if (!back) return;
    const reach = (p) => apply(back, p[0] - from.pivot[0], p[1] - from.pivot[1]);
    const first = reach(from.start);
    const least = 1 / view.zoom;
    drag(event, {
      threshold: 2,
      cursor: getComputedStyle(event.target).cursor,
      move: (_dx, _dy, e) => {
        const now = reach(from.inParent(e));
        // A corner right beside the pivot has no direction to scale in.
        const factors = first.map((v, i) => (Math.abs(v) < least ? null : now[i] / v));
        if (e.shiftKey) {
          const even = factors[0] === null || Math.abs((factors[1] ?? 0) - 1) > Math.abs(factors[0] - 1) ? factors[1] : factors[0];
          factors.fill(even);
        }
        const wanted = {};
        if (factors[0] !== null) wanted.scaleX = from.values.scaleX * factors[0];
        if (factors[1] !== null) wanted.scaleY = from.values.scaleY * factors[1];
        if (Object.keys(wanted).length) store.setValues(from.id, wanted, from.gesture, "Scale");
      },
    });
  },

  pivot(event) {
    const from = begin(event);
    // The design's own turn and scale decide how far the pivot moves; see `setPivot`.
    const back = from && invert(linear(from.node.transform));
    if (!back) return;
    const { pivotX = 0, pivotY = 0 } = from.node.transform ?? {};
    drag(event, {
      cursor: "move",
      move: (_dx, _dy, e) => {
        const now = from.inParent(e);
        const [dx, dy] = apply(back, now[0] - from.start[0], now[1] - from.start[1]);
        store.setPivot(from.id, pivotX + dx, pivotY + dy, from.gesture);
      },
    });
  },
};

/** Moves the selected node with the arrow keys. */
export function nudge(dx, dy, gesture) {
  const b = state.selected && store.bounds().get(state.selected);
  if (!b) return false;
  const { x, y } = store.values(state.selected);
  store.setValues(state.selected, { ...(dx && { x: x + dx }), ...(dy && { y: y + dy }) }, gesture, "Move");
  return true;
}

// ── Drawing ─────────────────────────────────────────────────────────────────────────────────────

export function drawViewport() {
  if (!ctx) return;
  const { width, height } = state.doc.artboard;
  const density = canvas.width / Math.max(1, area.clientWidth);
  const instance = store.shown();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.setTransform(view.zoom * density, 0, 0, view.zoom * density, view.x * density, view.y * density);
  if (state.mode === "preview") {
    // As on a website: nothing outside the artboard.
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.clip();
  }
  instance.draw(ctx);
  ctx.restore();
  drawBoard(width, height);
  drawHandles();
  drawBar();
}

/** The artboard's background lies under the canvas, and what sticks out of it is dimmed over it. */
function drawBoard(width, height) {
  const [x, y] = [view.x, view.y];
  const [w, hh] = [width * view.zoom, height * view.zoom];
  $("board").style.cssText = `transform: translate(${x}px, ${y}px); width: ${w}px; height: ${hh}px; --cell: ${gridCell()}px`;
  // For whoever needs to know the scale from outside, such as the tests.
  $("board").dataset.width = width;
  area.dataset.background = view.background;
  $("shade").style.clipPath =
    state.mode === "preview" ? "inset(100%)" : `path(evenodd, "M0 0H${area.clientWidth}V${area.clientHeight}H0ZM${x} ${y}H${x + w}V${y + hh}H${x}Z")`;
}

/** Grid lines are a round number of artboard pixels apart, and never too close to see. */
function gridCell() {
  let cell = 10;
  while (cell * view.zoom < 14) cell *= 2;
  return cell * view.zoom;
}

const outline = (b) => {
  const [x0, y0, x1, y1] = b.local;
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => toScreen(apply(b.matrix, x, y)));
};
const points = (corners) => corners.map((p) => p.map((v) => round(v, 2)).join(",")).join(" ");

function drawHandles() {
  if (state.mode !== "edit") return render(overlay);
  const all = store.bounds();
  const over = hovered !== state.selected && all.get(hovered);
  const b = state.selected && all.get(state.selected);
  render(overlay,
    over?.local && h("polygon", { key: "over", class: "over", points: points(outline(over)) }),
    b && clipOutline(b),
    b && boxHandles(b));
}

/** Where the selected node is cut off, which the drawing itself does not show. */
function clipOutline(b) {
  const clip = clipOf(store.selectedNode());
  if (!clip) return null;
  const [m0, m1, m2, m3, m4, m5] = b.matrix.map((v) => v * view.zoom);
  const look = { key: "clip", class: "clip", transform: `matrix(${m0} ${m1} ${m2} ${m3} ${m4 + view.x} ${m5 + view.y})` };
  if (clip.type === "circle" || clip.type === "ellipse") {
    const { cx = 0, cy = 0, r = 0, rx = r, ry = r } = clip;
    return h("ellipse", { ...look, cx, cy, rx, ry });
  }
  return h("path", { ...look, d: clip.d ?? newClip("path", boxOf(clip)).d });
}

function boxHandles(b) {
  const [px, py] = toScreen(b.pivot);
  const pivot = h("g", { key: "pivot", class: "pivot", transform: `translate(${px} ${py})` },
    h("path", { d: "M-9 0H9M0-9V9" }),
    h("circle", { r: 4.5 }),
    h("circle", { r: 11, class: "grip", "data-handle": "pivot" }, h("title", "Pivot")));
  if (!b.local) return pivot;
  const corners = outline(b);
  const [a, c] = corners;
  const middle = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
  // Out from the top edge, away from the bottom one.
  const down = [corners[3][0] - a[0], corners[3][1] - a[1]];
  let normal = [c[1] - a[1], a[0] - c[0]];
  if (Math.hypot(...normal) < 0.01) normal = down[0] || down[1] ? [-down[0], -down[1]] : [0, -1];
  if (normal[0] * down[0] + normal[1] * down[1] > 0) normal = normal.map((v) => -v);
  const size = Math.hypot(...normal);
  const knob = middle.map((v, i) => v + (normal[i] / size) * 24);
  const centre = [(corners[0][0] + corners[2][0]) / 2, (corners[0][1] + corners[2][1]) / 2];
  return h("g", { key: "box", class: "box" },
    h("polygon", { points: points(corners) }),
    h("line", { x1: middle[0], y1: middle[1], x2: knob[0], y2: knob[1] }),
    h("circle", { cx: knob[0], cy: knob[1], r: 4.5 }),
    h("circle", { cx: knob[0], cy: knob[1], r: 11, class: "grip turn", "data-handle": "rotate" }, h("title", "Rotate. Hold Shift for steps of 15°.")),
    pivot,
    corners.map(([x, y], i) => {
      const falling = (x - centre[0]) * (y - centre[1]) >= 0;
      return h("g", { key: i },
        h("rect", { x: x - 3.5, y: y - 3.5, width: 7, height: 7 }),
        h("rect", { x: x - 8, y: y - 8, width: 16, height: 16, class: `grip ${falling ? "nwse" : "nesw"}`, "data-handle": "scale", "data-corner": i }, h("title", "Scale. Hold Shift to keep the proportions.")));
    }));
}

function drawBar() {
  render($("view-bar"),
    h("div.segmented", { role: "group", "aria-label": "Background" },
      BACKGROUNDS.map(([value, label]) =>
        h("button", {
          key: value, type: "button", title: `${label} background`, "aria-label": `${label} background`, "aria-pressed": String(view.background === value),
          onclick: () => {
            view.background = value;
            drawViewport();
          },
        }, h("i", { class: `tile ${value}` })))),
    h("div.zoom", {},
      h("button.icon-button", { type: "button", "aria-label": "Zoom out", title: "Zoom out", onclick: () => zoomBy(1 / 1.25) }, "−"),
      h("button.percent", { type: "button", title: "Zoom to 100%", onclick: () => zoomBy(1 / view.zoom) }, `${Math.round(view.zoom * 100)}%`),
      h("button.icon-button", { type: "button", "aria-label": "Zoom in", title: "Zoom in", onclick: () => zoomBy(1.25) }, "+"),
      h("button.quiet", { type: "button", title: "Fit the artboard", "aria-pressed": String(view.fitted), onclick: fit }, "Fit")));
}
