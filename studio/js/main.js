// Starts the editor: connects the state to the panels, and the keyboard and clipboard to the state.
import { drag, h, render } from "./dom.js";
import { startEngine } from "./engine.js";
import { drawHud } from "./hud.js";
import { drawInspector } from "./inspector.js";
import { drawLayers } from "./layers.js";
import { drawMachine } from "./machine.js";
import { clamp } from "./model.js";
import * as store from "./store.js";
import { drawPlayhead, drawTimeline, drawTransport, startTimeline, stepKey } from "./timeline.js";
import { askForSvg, chooseFile, drawToolbar, exportFile, looksLikeSvg, openFile, openPreset, openText, startToolbar } from "./toolbar.js";
import { segmented } from "./ui.js";
import { drawViewport, fit, holdSpace, nudge, startViewport, zoomBy } from "./viewport.js";

const { state } = store;
const $ = (id) => document.getElementById(id);

function drawAll(reasons) {
  drawViewport();
  drawHud();
  drawInspector();
  drawTransport();
  if (!reasons.has("all")) {
    drawPlayhead();
    // The live values of the inputs are in this tab too.
    if (state.mode === "preview") drawMachine();
    return;
  }
  drawToolbar();
  drawLayers();
  drawTabs();
  drawTimeline();
  drawMachine();
  drawToast();
}

function drawTabs() {
  render($("tabs"), segmented("Panel", [["timeline", "Timeline"], ["machine", "State machine"]], state.tab, (tab) => {
    state.tab = tab;
    store.invalidate();
  }));
  $("timeline").hidden = state.tab !== "timeline";
  $("machine").hidden = state.tab !== "machine";
}

function drawToast() {
  render($("toast"), state.toast && h("p", { "data-kind": state.toast.kind }, state.toast.text));
}

// ── Keyboard ────────────────────────────────────────────────────────────────────────────────────

const typing = (el) => el?.matches?.("textarea, select, input:not([type=range], [type=checkbox], [type=radio], [type=color])");
let nudging = null;

const WITH_COMMAND = {
  z: (e) => (e.shiftKey ? store.redo() : store.undo()),
  y: store.redo,
  d: store.duplicateSelected,
  g: store.group,
  o: chooseFile,
  s: exportFile,
  0: fit,
  "+": () => zoomBy(1.25),
  "=": () => zoomBy(1.25),
  "-": () => zoomBy(1 / 1.25),
};
const ALONE = {
  Home: () => store.setTime(0),
  End: () => store.setTime(Infinity),
  ",": () => stepKey(-1),
  ".": () => stepKey(1),
  p: () => store.setMode(state.mode === "edit" ? "preview" : "edit"),
  k: () => { state.autoKey = !state.autoKey; store.invalidate(); },
  Escape: () => (state.key ? store.selectKey(null) : store.select(null)),
};
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function onKeyDown(event) {
  if (document.querySelector("dialog[open]")) return;
  const command = event.metaKey || event.ctrlKey;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  // In a text field the browser's own undo and shortcuts are the right ones.
  if (typing(event.target) && !(command && (key === "s" || key === "0"))) return;
  if (command) {
    if (key === "v" && !event.shiftKey) return expectPaste();
    if (!WITH_COMMAND[key]) return;
    event.preventDefault();
    return WITH_COMMAND[key](event);
  }
  if (event.altKey) return;
  if (event.key === " ") {
    // Someone who got to a button with Tab wants to press it.
    if (event.target.closest?.("button:focus-visible, a, [popover]")) return;
    event.preventDefault();
    if (!event.repeat) holdSpace(true);
    return;
  }
  if ((event.key === "Delete" || event.key === "Backspace") && state.mode === "edit") {
    event.preventDefault();
    return store.removeSelected();
  }
  const way = ARROWS[event.key];
  if (way && state.mode === "edit" && !event.target.closest?.("[popover], input")) {
    const step = event.shiftKey ? 10 : 1;
    // Holding the key down is one move.
    nudging = event.repeat ? nudging : {};
    if (nudge(way[0] * step, way[1] * step, nudging)) event.preventDefault();
    return;
  }
  ALONE[key]?.();
}

function onKeyUp(event) {
  if (event.key !== " ") return;
  if (!$("viewport").classList.contains("can-pan")) return;
  event.preventDefault();
  if (!holdSpace(false)) store.play();
}

// ── Clipboard and files ─────────────────────────────────────────────────────────────────────────

let pasted = false;

/** Some browsers send no paste event when no field has the focus. Then there is a field to paste in. */
function expectPaste() {
  pasted = false;
  setTimeout(() => { if (!pasted && !document.querySelector("dialog[open]")) askForSvg(); }, 250);
}

/** Figma's "Copy as SVG" is plain text. Other programs give a file or HTML. */
async function onPaste(event) {
  pasted = true;
  if (typing(event.target) || document.querySelector("dialog[open]")) return;
  const data = event.clipboardData;
  const file = [...data.files].find((f) => /svg|json/.test(f.type + f.name));
  const text = [data.getData("text/plain"), data.getData("text/html")].find((t) => looksLikeSvg(t) || /^\s*\{/.test(t));
  if (!file && !text) return store.toast("There is no SVG on the clipboard. In Figma: right-click, Copy as, Copy as SVG.");
  event.preventDefault();
  if (text) openText(text, "Pasted");
  else await openFile(file);
}

function acceptDrops(area) {
  let depth = 0;
  const show = (on) => area.classList.toggle("drop", on);
  addEventListener("dragenter", (e) => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    depth++;
    show(true);
  });
  addEventListener("dragleave", () => {
    depth = Math.max(0, depth - 1);
    if (!depth) show(false);
  });
  // Also outside the canvas, or a file dropped a little beside it would replace the whole page.
  addEventListener("dragover", (e) => e.preventDefault());
  addEventListener("drop", (e) => {
    e.preventDefault();
    depth = 0;
    show(false);
    openFile(e.dataTransfer.files[0]);
  });
}

function resizeBottom(event) {
  const from = $("bottom").offsetHeight;
  event.preventDefault();
  drag(event, { cursor: "ns-resize", move: (_dx, dy) => setBottom(from - dy) });
}
const setBottom = (height) => document.documentElement.style.setProperty("--bottom", `${clamp(height, 140, innerHeight - 240)}px`);

// ── Start ───────────────────────────────────────────────────────────────────────────────────────

try {
  await startEngine();
  store.onFrame(drawAll);
  store.start();
  startViewport();
  startTimeline();
  startToolbar();
  acceptDrops($("viewport"));
  addEventListener("keydown", onKeyDown);
  addEventListener("keyup", onKeyUp);
  addEventListener("blur", () => holdSpace(false));
  addEventListener("paste", onPaste);
  addEventListener("beforeunload", (e) => { if (store.isDirty()) e.preventDefault(); });
  $("resize").addEventListener("pointerdown", resizeBottom);
  $("resize").addEventListener("keydown", (e) => {
    const way = { ArrowUp: 1, ArrowDown: -1 }[e.key];
    if (!way) return;
    e.preventDefault();
    e.stopPropagation();
    setBottom($("bottom").offsetHeight + way * 20);
  });
  // `?open=spark` starts with another preset.
  const wanted = new URLSearchParams(location.search).get("open");
  await openPreset(store.PRESETS.includes(wanted) ? wanted : store.PRESETS[0]);
  store.forgetHistory();
  document.documentElement.dataset.ready = "";
} catch (error) {
  console.error(error);
  $("failure").hidden = false;
  $("failure").textContent = `Rivlet Studio could not start. ${error.message}`;
}
