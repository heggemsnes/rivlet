// The left panel: the nodes as a tree, with the one in front at the top.
import { drag, h, render } from "./dom.js";
import { layersOf, moveNode, renameId, round, shift } from "./model.js";
import * as store from "./store.js";
import { icon, iconButton } from "./ui.js";

const { state } = store;
const ROW = 28;
const panel = document.getElementById("layers");
/** While a row is dragged: `{ id, targetId, where }`. */
let drop = null;

export function drawLayers() {
  const rows = visibleRows();
  const nothing = !state.selected;
  render(panel,
    h("header", {}, h("h2", "Layers"),
      h("div.tools", {},
        iconButton("group", "Group the selected layer (Mod+G)".replace("Mod+", "⌘"), { "data-add": "group", onclick: store.group }),
        iconButton("rect", "Add rectangle", { "data-add": "rect", onclick: () => store.addNode("rect") }),
        iconButton("circle", "Add circle", { "data-add": "circle", onclick: () => store.addNode("circle") }),
        iconButton("path", "Add path", { "data-add": "path", onclick: () => store.addNode("path") }))),
    h("div.tree", { role: "tree", "aria-label": "Layers", onclick, ondblclick, onpointerdown },
      rows.map(row),
      !rows.length && h("p.empty", "Add a shape above, or paste an SVG from Figma.")),
    h("footer", {},
      iconButton("up", "Move up", { disabled: nothing, onclick: () => step(true) }),
      iconButton("down", "Move down", { disabled: nothing, onclick: () => step(false) }),
      iconButton("copy", "Duplicate", { disabled: nothing, onclick: store.duplicateSelected }),
      iconButton("trash", "Delete", { disabled: nothing, onclick: () => { state.key = null; store.removeSelected(); } })));
}

/** Without what is inside closed groups. */
function visibleRows() {
  const hidden = new Set();
  return layersOf(state.doc).filter(({ node, parent }) => {
    if (parent && (hidden.has(parent.id) || state.closed.has(parent.id))) {
      hidden.add(node.id);
      return false;
    }
    return true;
  });
}

function row({ node, depth }) {
  const { id, type } = node;
  const isGroup = type === "group";
  const shown = node.visible !== false;
  const name = node.name ?? id;
  return h("div.layer", {
    key: id, role: "treeitem", "data-id": id, "data-type": type, "aria-selected": String(state.selected === id), "aria-level": depth + 1,
    "aria-expanded": isGroup ? String(!state.closed.has(id)) : null, class: shown ? "" : "off", style: `--depth: ${depth}`,
    "data-drop": drop?.targetId === id ? drop.where : null,
  },
    isGroup ? h("button.twist", { type: "button", tabindex: "-1", "data-do": "twist", "aria-label": "Open or close" }, icon(state.closed.has(id) ? "closed" : "open")) : h("span.twist"),
    h("span.type", { title: node.clipPath ? `${type}, clipped` : type }, icon(type)),
    state.renaming === id
      ? h("input.rename", { key: "rename", type: "text", value: name, "aria-label": "Layer name", ref: (el) => requestAnimationFrame(() => el.select()), onkeydown, onblur: (e) => rename(id, e.target.value) })
      : h("span.name", { title: name === id ? type : `${type}, id ${id}` }, name),
    h("button.eye", { type: "button", "data-do": "eye", "aria-label": shown ? `Hide ${name}` : `Show ${name}`, "aria-pressed": String(!shown) }, icon(shown ? "eye" : "hidden")));
}

const idAt = (event) => event.target.closest("[data-id]")?.dataset.id ?? null;

function onclick(event) {
  const id = idAt(event);
  if (event.target.closest(".rename")) return;
  const action = event.target.closest("[data-do]")?.dataset.do;
  if (action === "eye") {
    store.editNode(id, "Visibility", (n) => {
      if (n.visible === false) delete n.visible;
      else n.visible = false;
    });
  } else if (action === "twist") {
    state.closed.has(id) ? state.closed.delete(id) : state.closed.add(id);
    store.invalidate();
  } else {
    store.select(id);
  }
}

function ondblclick(event) {
  if (event.target.closest("[data-do]")) return;
  state.renaming = idAt(event);
  store.invalidate();
}

function onkeydown(event) {
  if (event.key === "Escape") state.renaming = null;
  if (event.key === "Enter" || event.key === "Escape") event.target.blur();
}

/** The name is for people. The id, which tracks and listeners use, is in the inspector. */
function rename(id, text) {
  const wanted = state.renaming === id && text.trim();
  state.renaming = null;
  if (wanted) {
    store.editNode(id, "Rename", (n) => {
      if (wanted === n.id) delete n.name;
      else n.name = wanted;
    });
  }
  store.invalidate();
}

export const changeId = (from, to) => store.change("Change id", (doc) => {
  renameId(doc, from, to);
  state.selected = to;
});

const step = (up) => store.change(up ? "Move up" : "Move down", (doc) => shift(doc, state.selected, up));

/** Drags a row over, under or into another one. */
function onpointerdown(event) {
  const id = idAt(event);
  if (event.button !== 0 || !id || event.target.closest("[data-do], input")) return;
  drag(event, {
    threshold: 5,
    cursor: "grabbing",
    move: (_dx, _dy, e) => {
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest(".layer");
      if (el) {
        const part = round((e.clientY - el.getBoundingClientRect().top) / ROW, 2);
        const into = el.dataset.type === "group" && part > 0.3 && (part < 0.7 || !state.closed.has(el.dataset.id));
        drop = { targetId: el.dataset.id, where: into ? "into" : part < 0.5 ? "over" : "under" };
      } else {
        drop = null;
      }
      store.invalidate();
    },
    end: (moved) => {
      const to = drop;
      drop = null;
      if (moved && to) store.change("Reorder", (doc) => moveNode(doc, id, to.targetId, to.where));
      store.invalidate();
    },
  });
}
