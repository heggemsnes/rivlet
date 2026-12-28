// The dialog that shows how to use the document: in React, in HTML, or as one file.
import { hostInputs, listenedInputs } from "../../rivlet-export.js";
import { h, render } from "./dom.js";
import { fileName, htmlSnippet, reactSnippet, rolesOf } from "./snippet.js";
import { exportFile, exportHtml, exportSvg } from "./toolbar.js";
import { state } from "./store.js";
import { copy, icon } from "./ui.js";

const dialog = document.getElementById("code-dialog");
const TABS = [["react", "React"], ["html", "HTML"], ["standalone", "Standalone"]];
let tab = "react";
/** What was last copied, and whether it went well. */
let copied = null;

export function showCode() {
  copied = null;
  draw();
  dialog.showModal();
}

function pick(next) {
  tab = next;
  copied = null;
  draw();
}

/** The arrow keys go between tabs, as they do in other programs. */
function onTabKey(event) {
  const way = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
  if (!way) return;
  event.preventDefault();
  const at = TABS.findIndex(([id]) => id === tab);
  pick(TABS[(at + way + TABS.length) % TABS.length][0]);
  dialog.querySelector('[role="tab"][aria-selected="true"]').focus();
}

/** Text in a box, with a button that copies it. */
function code(id, text, label) {
  const mine = copied?.id === id;
  return h("div.code", { key: id },
    h("pre", { tabindex: 0, "aria-label": label }, h("code", { "data-code": id }, text)),
    h("button.quiet.framed", {
      type: "button", "data-copy": id, "aria-label": `Copy ${label}`,
      onclick: async () => {
        copied = { id, done: await copy(text) };
        draw();
      },
    }, mine ? (copied.done ? "Copied" : "Select and copy") : "Copy"));
}

function save() {
  return h("button.quiet.framed", { type: "button", "data-save": "", onclick: exportFile }, icon("import"), fileName(state.doc));
}

const PANELS = {
  react: (roles) => [
    h("ol.steps", {},
      h("li", {}, h("p", "Install the package."), code("install", "npm install rivlet-web", "the install command")),
      h("li", {}, h("p", "Save the animation beside your component."), save()),
      h("li", {}, h("p", explain(roles)), code("react", reactSnippet(state.doc, roles), "the React component"))),
    h("p.note", "If your bundler does not copy wasm files from packages, import from ", h("code", "rivlet-web/react/inline"), ". It has the engine inside."),
  ],
  html: (roles) => [
    h("ol.steps", {},
      h("li", {}, h("p", "Save the animation beside your page."), save()),
      h("li", {}, h("p", explain(roles)), code("html", htmlSnippet(state.doc, roles), "the HTML"))),
    h("p.note", "This works in plain HTML, Astro, Vue, Svelte and WordPress. Give ", h("code", "rivlet-player"), " its width with CSS."),
  ],
  standalone: () => [
    h("div.files", {},
      file("html", "Web page", "The animation, the player and the engine in one file. It opens straight from disk.", ".html", exportHtml),
      file("svg", "This frame", "What the canvas shows now, as a still picture.", ".svg", exportSvg)),
  ],
};

function file(id, title, text, extension, run) {
  return h("section", { key: id }, h("h3", title), h("p", text), h("button.primary", { type: "button", "data-download": id, onclick: run }, `Download ${extension}`));
}

/** One sentence on what will set the animation in motion. */
function explain({ hover, visible, triggers, values }) {
  if (hover) return "Hovering anywhere on the card plays it.";
  if (visible) return "It plays when it scrolls into view.";
  if (triggers.length || values.length) return "The page sets the inputs.";
  return "It plays by itself, and answers to the pointer if the animation does.";
}

function draw() {
  const roles = rolesOf(state.doc, hostInputs(state.doc), listenedInputs(state.doc));
  render(dialog,
    h("header", {},
      h("h2", { id: "code-title" }, "Use it on a page"),
      h("div.segmented", { role: "tablist", "aria-label": "Kind of page", onkeydown: onTabKey },
        TABS.map(([id, label]) =>
          h("button", { key: id, type: "button", role: "tab", id: `tab-${id}`, "aria-selected": String(id === tab), "aria-controls": "code-panel", tabindex: id === tab ? 0 : -1, onclick: () => pick(id) }, label)))),
    h("div", { key: tab, id: "code-panel", role: "tabpanel", "aria-labelledby": `tab-${tab}` }, PANELS[tab](roles)),
    h("p.sr-only", { role: "status" }, copied ? (copied.done ? "Copied to the clipboard." : "The browser did not let us copy. Select the text and copy it.") : ""),
    h("footer", {}, h("span"), h("button.quiet", { type: "button", "data-close": "", onclick: () => dialog.close() }, "Close")));
}

dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
