// The bar at the top, and the dialogs that it opens.
import { h, render } from "./dom.js";
import { frameToSvg, standaloneHtml } from "../../rivlet-export.js";
import { showCode } from "./code.js";
import { fileName } from "./snippet.js";
import * as store from "./store.js";
import { blank, slug } from "./model.js";
import { icon, iconButton, menu, segmented, shortcut, textField } from "./ui.js";
import { fit } from "./viewport.js";

const { state } = store;
const bar = document.getElementById("toolbar");
const svgDialog = document.getElementById("svg-dialog");
const picker = document.getElementById("file");

export function drawToolbar() {
  bar.dataset.mode = state.mode;
  render(bar,
    h("div.side", {},
      h("span.brand", {}, h("svg", { viewBox: "3 3 26 26", "aria-hidden": "true" }, h("path.stream", { d: "M5 23C10.5 23 10.5 11 16 11S21.5 23 27 23" }), h("path.key-mark", { d: "M16 5.5 21.5 11 16 16.5 10.5 11z" })), "Rivlet Studio"),
      menu("file", ["File", icon("more")], fileItems()),
      h("span.dirty", { id: "dirty", title: store.isDirty() ? "There are changes that are not exported" : null, "data-on": store.isDirty() ? "" : null }),
      textField("Document title", state.doc.name || "Untitled", (name) => store.change("Rename", (doc) => { doc.name = name; }), { id: "title", class: "title-field" })),
    h("div.middle", {},
      iconButton("undo", `Undo (${shortcut("Mod+Z")})`, { id: "undo", disabled: !store.canUndo(), onclick: store.undo }),
      iconButton("redo", `Redo (${shortcut("Shift+Mod+Z")})`, { id: "redo", disabled: !store.canRedo(), onclick: store.redo }),
      segmented("Mode", [["edit", "Edit"], ["preview", "Preview"]], state.mode, store.setMode, { id: "mode", class: "mode" }),
      h("button.auto-key", { type: "button", id: "auto-key", "aria-pressed": String(state.autoKey), title: "When this is on, every change becomes a keyframe at the playhead", onclick: () => { state.autoKey = !state.autoKey; store.invalidate(); } }, icon("record"), "Auto-Key")),
    h("div.side.end", {},
      h("a.quiet", { href: "../" }, "Demo"),
      h("button.quiet", { type: "button", id: "import-svg", onclick: askForSvg }, icon("import"), "Import SVG"),
      h("button.quiet", { type: "button", id: "copy-code", onclick: showCode }, icon("code"), "Copy code"),
      h("button.primary", { type: "button", id: "export", title: `Export .rivlet.json (${shortcut("Mod+S")})`, onclick: exportFile }, "Export"),
      menu("export", icon("more"), EXPORTS, { class: "export", button: { id: "export-more", class: "primary", "aria-label": "More ways to export" } })));
}

const EXPORTS = [
  { id: "export-json", label: ".rivlet.json", hint: "for websites", run: exportFile },
  { id: "export-html", label: "Standalone HTML", hint: "to share", run: exportHtml },
  { id: "export-svg", label: "SVG of this frame", hint: "still", run: exportSvg },
];

const fileItems = () => [
  { id: "new", label: "New blank", run: () => openAnd(() => store.replaceDocument(blank(), "New")) },
  { id: "open", label: "Open .rivlet.json…", hint: shortcut("Mod+O"), run: chooseFile },
  { id: "import", label: "Import SVG…", run: askForSvg },
  { id: "export", label: "Export .rivlet.json", hint: shortcut("Mod+S"), run: exportFile },
  "-",
  { heading: "Presets" },
  ...store.PRESETS.map((name) => ({ id: name, label: name, run: () => openPreset(name) })),
];

/** Shows all of a new document. */
async function openAnd(load) {
  if (await load()) fit();
}
export const openPreset = (name) => openAnd(() => store.openPreset(name));

// ── Files ───────────────────────────────────────────────────────────────────────────────────────

export function chooseFile() {
  picker.value = "";
  picker.click();
}

/** Opens a file by what is in it, not by its name. */
export async function openFile(file) {
  if (file) openText(await file.text(), file.name.replace(/(\.rivlet)?\.\w+$/, ""));
}

export const looksLikeSvg = (text) => /<(svg|g|path|rect|circle|ellipse|polygon|polyline|line)[\s>/]/i.test(text);

export function openText(text, name) {
  if (looksLikeSvg(text) && !/^\s*\{/.test(text)) importSvg(text, { name });
  else openAnd(() => store.openText(text));
}

function importSvg(text, options) {
  const wasEmpty = options.replace || !state.doc.nodes.length;
  const done = store.importSvg(text, options);
  if (done && wasEmpty) fit();
  return done;
}

function download(content, name, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  store.toast(`Exported ${name}.`);
}

const named = (extension) => fileName(state.doc).replace(/\.rivlet\.json$/, extension);

export function exportFile() {
  download(store.exportText(), fileName(state.doc), "application/json");
  store.markSaved();
}

/** The animation as a page that plays it, with the player and the engine inside. */
export async function exportHtml() {
  const document = store.exportText();
  const name = named(".html");
  try {
    const [script, wasm] = await Promise.all(["rivlet-standalone.js", "rivlet-player.wasm"].map(async (file) => {
      const response = await fetch(new URL(`../../${file}`, import.meta.url));
      if (!response.ok) throw new Error(`${file} could not be loaded (${response.status})`);
      return new Uint8Array(await response.arrayBuffer());
    }));
    download(standaloneHtml({ document, script: new TextDecoder().decode(script), wasm }), name, "text/html");
  } catch (error) {
    store.toast(`The page was not exported: ${error.message}.`, "error");
  }
}

/** What the canvas shows now, without the editor's own handles. */
export function exportSvg() {
  download(frameToSvg(store.shown().frame(), { title: state.doc.name, prefix: slug(state.doc.name) || "rivlet" }), named(".svg"), "image/svg+xml");
}

// ── Dialogs ─────────────────────────────────────────────────────────────────────────────────────

export function askForSvg() {
  const text = svgDialog.querySelector("textarea");
  text.value = "";
  svgDialog.showModal();
  text.focus();
}

export function startToolbar() {
  picker.addEventListener("change", () => openFile(picker.files[0]));
  const text = svgDialog.querySelector("textarea");
  svgDialog.querySelector("[data-choose]").addEventListener("click", () => {
    svgDialog.close();
    chooseFile();
  });
  svgDialog.querySelector("form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!text.value.trim()) return text.focus();
    if (importSvg(text.value, { replace: event.submitter?.value === "new" })) svgDialog.close();
  });
  svgDialog.querySelector("[data-close]").addEventListener("click", () => svgDialog.close());
  svgDialog.addEventListener("click", (e) => { if (e.target === svgDialog) svgDialog.close(); });
}
