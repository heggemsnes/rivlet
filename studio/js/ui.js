// Fields and buttons that the panels share.
import { drag, h } from "./dom.js";
import { clamp, keyAt, round, trackOf } from "./model.js";
import { currentTimeline, state, toggleKey } from "./store.js";

// ── Icons ───────────────────────────────────────────────────────────────────────────────────────

/** Drawn on 16 × 16. A path that starts with "!" is filled. */
const ICONS = {
  group: ["M2.5 5.5h11v7h-11zM2.5 5.5v-2h4l1.2 2"],
  path: ["M3 12C3 5 13 11 13 4"],
  rect: ["M3 3.5h10v9H3z"],
  circle: ["M8 2.8a5.2 5.2 0 1 0 0 10.4A5.2 5.2 0 0 0 8 2.8z"],
  ellipse: ["M8 4.3c-3.3 0-5.7 1.6-5.7 3.7s2.4 3.7 5.7 3.7 5.7-1.6 5.7-3.7S11.3 4.3 8 4.3z"],
  instance: ["M8 2.2 13.8 8 8 13.8 2.2 8z", "!M8 5.9 10.1 8 8 10.1 5.9 8z"],
  eye: ["M1.8 8S4 3.9 8 3.9 14.2 8 14.2 8 12 12.1 8 12.1 1.8 8 1.8 8z", "M8 6.4a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2z"],
  hidden: ["M2.5 6.5S4.3 9.8 8 9.8s5.5-3.3 5.5-3.3M4 8.8 2.8 10.6M8 9.8v2.1M12 8.8l1.2 1.8"],
  open: ["M4.5 6.5 8 10l3.5-3.5"],
  closed: ["M6.5 4.5 10 8l-3.5 3.5"],
  plus: ["M8 3.5v9M3.5 8h9"],
  cross: ["M4.5 4.5l7 7M11.5 4.5l-7 7"],
  trash: ["M3 4.5h10M6.5 4.5v-1.7h3v1.7M4.5 4.5l.6 8.7h5.8l.6-8.7"],
  copy: ["M5.5 5.5h7v7h-7z", "M10.5 5.5v-2h-7v7h2"],
  up: ["M8 12.5v-9M4.5 7 8 3.5 11.5 7"],
  down: ["M8 3.5v9M4.5 9 8 12.5 11.5 9"],
  undo: ["M5.5 3 2.8 5.8l2.7 2.7M3 5.8h6.2a3.6 3.6 0 0 1 0 7.2H6"],
  redo: ["M10.5 3l2.7 2.8-2.7 2.7M13 5.8H6.8a3.6 3.6 0 0 0 0 7.2H10"],
  play: ["!M5 3.2v9.6L13 8z"],
  pause: ["!M4.5 3.5h2.6v9H4.5zM8.9 3.5h2.6v9H8.9z"],
  start: ["!M12 3.5v9L5.5 8zM4 3.5h1.4v9H4z"],
  previous: ["M7 4.5 3.5 8 7 11.5", "!M11 5.6 13.4 8 11 10.4 8.6 8z"],
  next: ["M9 4.5 12.5 8 9 11.5", "!M5 5.6 7.4 8 5 10.4 2.6 8z"],
  restart: ["M12.8 8A4.8 4.8 0 1 1 11 4.2M11.4 1.8v2.7H8.7"],
  bolt: ["!M9 1.8 3.6 9h3.7l-.6 5.2L12.4 7H8.6z"],
  record: ["!M8 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8z"],
  centre: ["M8 5.4a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2zM8 1.8v3.6M8 10.6v3.6M1.8 8h3.6M10.6 8h3.6"],
  import: ["M8 2.5v7.4M4.8 6.8 8 10l3.2-3.2M3 13h10"],
  code: ["M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5"],
  more: ["M4.5 6.5 8 10l3.5-3.5"],
};

export const icon = (name) =>
  h("svg.icon", { viewBox: "0 0 16 16", "aria-hidden": "true" }, ICONS[name].map((d) => h("path", d[0] === "!" ? { d: d.slice(1), class: "solid" } : { d })));

export const iconButton = (name, title, props = {}) => h("button.icon-button", { type: "button", title, "aria-label": title, ...props }, icon(name));

/** One choice of a few, side by side. `options` are `[value, label]`. */
export const segmented = (label, options, value, onpick, props = {}) =>
  h("div.segmented", { role: "group", "aria-label": label, ...props },
    options.map(([v, text, title]) => h("button", { key: v, type: "button", title, "aria-pressed": String(v === value), onclick: () => onpick(v) }, text)));

export const select = (label, options, value, onpick, props = {}) =>
  h("select", { "aria-label": label, value: value ?? "", onchange: (e) => onpick(e.target.value), ...props },
    options.map(([v, text]) => h("option", { key: v, value: v }, text)));

/** Text that is set on Enter and when the field is left. `onset` answers false to take it back. */
export const textField = (label, value, onset, props = {}) =>
  h("input.text", {
    type: "text", "aria-label": label, spellcheck: "false", autocomplete: "off", value,
    onkeydown: (e) => {
      if (e.key === "Enter") e.target.blur();
      if (e.key === "Escape") {
        e.target.value = value;
        e.target.blur();
      }
    },
    onchange: (e) => {
      const text = e.target.value.trim();
      if (text === value || !text || onset(text) === false) e.target.value = value;
    },
    ...props,
  });

/** Text over several lines, such as path data. Enter sets it, and Shift+Enter breaks the line. */
export const textArea = (label, value, onset, props = {}) =>
  h("textarea", {
    rows: 3, spellcheck: "false", "aria-label": label, value,
    onkeydown: (e) => {
      if (e.key === "Escape") e.target.value = value;
      if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey)) e.target.blur();
    },
    onchange: (e) => {
      const text = e.target.value.trim();
      if (text !== value && (!text || onset(text) === false)) e.target.value = value;
    },
    ...props,
  });

// ── Numbers ─────────────────────────────────────────────────────────────────────────────────────

const show = (v, digits) => String(round(v, digits));

/** Reads "12,5", "12.5 px" and small sums such as "480/2". */
function readNumber(text, unit = "") {
  const plain = text.replaceAll(",", ".").replace(unit, "").replace(/\s|px|ms|°|%|×/g, "");
  const sum = /^(-?[\d.]+)([-+*/])(-?[\d.]+)$/.exec(plain);
  if (!sum) return plain === "" ? NaN : Number(plain);
  const [a, b] = [Number(sum[1]), Number(sum[3])];
  return { "+": a + b, "-": a - b, "*": a * b, "/": a / b }[sum[2]];
}

/**
 * A number with a label that can be dragged sideways. Shift is ten times faster, Alt ten times
 * slower. `onset(value, gesture)`; one drag is one gesture. An empty field gives `null` when `optional`.
 */
export function numberField({ label, title = label, value, onset, step = 1, digits = 2, min, max, unit = "", optional, placeholder, disabled, ...rest }) {
  const fits = (v) => round(clamp(v, min, max), digits);
  const size = (e) => step * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1);
  return h("div.number", { title, ...rest },
    label && h("span.scrub", {
      "aria-hidden": "true",
      onpointerdown: (e) => {
        if (e.button !== 0 || disabled) return;
        e.preventDefault();
        const from = value ?? 0;
        const gesture = {};
        drag(e, { cursor: "ew-resize", threshold: 2, move: (dx, _, now) => onset(fits(from + Math.round(dx) * size(now)), gesture) });
      },
    }, label),
    h("input", {
      type: "text", inputmode: "decimal", "aria-label": title, autocomplete: "off", disabled, placeholder,
      value: value === null || value === undefined ? "" : show(value, digits) + unit,
      onfocus: (e) => e.target.select(),
      onkeydown: (e) => {
        if (e.key === "Enter") e.target.blur();
        if (e.key === "Escape") {
          e.target.value = value === null || value === undefined ? "" : show(value, digits) + unit;
          e.target.blur();
        }
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        const next = fits((readNumber(e.target.value, unit) || 0) + (e.key === "ArrowUp" ? 1 : -1) * size(e));
        e.target.value = show(next, digits) + unit;
        onset(next, e.target);
        e.target.select();
      },
      onchange: (e) => {
        const wanted = readNumber(e.target.value, unit);
        if (optional && e.target.value.trim() === "") onset(null);
        else if (Number.isFinite(wanted)) {
          onset(fits(wanted));
          e.target.value = show(fits(wanted), digits) + unit;
        } else e.target.value = value === null || value === undefined ? "" : show(value, digits) + unit;
      },
    }));
}

// ── Colours ─────────────────────────────────────────────────────────────────────────────────────

const measure = document.createElement("canvas").getContext("2d", { willReadFrequently: true });

/** Any colour as `[#rrggbb, alpha]`, or null when it is not one. */
export function readColor(text) {
  const wanted = /^[\da-f]{3,8}$/i.test(text) ? `#${text}` : text;
  if (!CSS.supports("color", wanted)) return null;
  measure.fillStyle = "#000";
  measure.fillStyle = wanted;
  const found = measure.fillStyle;
  if (found[0] === "#") return [found, 1];
  const [r, g, b, a] = found.match(/[\d.]+/g).map(Number);
  return [`#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`, a];
}

const withAlpha = (rgb, alpha) => (alpha >= 1 ? rgb : rgb + Math.round(clamp(alpha, 0, 1) * 255).toString(16).padStart(2, "0"));

/** A swatch that opens the system's picker, the hex value and the opacity. */
export function colorField({ label, value, onset }) {
  const [rgb, alpha] = readColor(value) ?? ["#000000", 1];
  return h("div.color", {},
    h("label.swatch", { style: `--color: ${value}` },
      h("input", {
        type: "color", "aria-label": `${label} colour`, value: rgb,
        // The picker stays open while it sends new colours. Together they are one change.
        oninput: (e) => onset(withAlpha(e.target.value, alpha || 1), (e.target.gesture ??= {})),
        onchange: (e) => { e.target.gesture = null; },
      })),
    textField(`${label} hex`, rgb.toUpperCase(), (text) => {
      const read = readColor(text);
      if (!read) return false;
      onset(withAlpha(read[0], read[1] < 1 ? read[1] : alpha || 1));
    }, { class: "hex" }),
    numberField({ label: "", title: `${label} opacity`, value: alpha * 100, unit: "%", digits: 0, min: 0, max: 100, onset: (v, g) => onset(withAlpha(rgb, v / 100), g) }));
}

// ── Keyframes ───────────────────────────────────────────────────────────────────────────────────

export const diamond = () => h("svg.diamond", { viewBox: "0 0 10 10", "aria-hidden": "true" }, h("path", { d: "M5 .9 9.1 5 5 9.1.9 5z" }));

/** Adds or removes a keyframe at the playhead. Filled when there is one, coloured when the property moves. */
export function keyButton(id, property, label) {
  const track = trackOf(currentTimeline(), id, property);
  const here = Boolean(keyAt(track, state.time));
  const title = `${here ? "Remove" : "Add"} ${label.toLowerCase()} keyframe`;
  return h("button.key-button", {
    type: "button", title, "aria-label": title, "aria-pressed": String(here), "data-animated": track ? "" : null, "data-key-for": property,
    onclick: () => toggleKey(id, property),
  }, diamond());
}

// ── Menus and dialogs ───────────────────────────────────────────────────────────────────────────

/** Items are `{ label, hint, run }`, `{ heading }` or `"-"`. */
export function menu(label, content, items, { button = {}, ...props } = {}) {
  return h("div.menu", { ...props },
    h("button.quiet", { type: "button", popovertarget: `menu-${label}`, "aria-haspopup": "menu", ...button }, content),
    h("div.popover", { id: `menu-${label}`, popover: "auto", role: "menu", onbeforetoggle: placeMenu },
      items.map((it) =>
        it === "-" ? h("hr")
        : it.heading ? h("p", it.heading)
        : h("button", {
            type: "button", role: "menuitem", "data-item": it.id,
            onclick: (e) => {
              e.currentTarget.closest("[popover]").hidePopover();
              it.run();
            },
          }, h("span", it.label), it.hint && h("kbd", it.hint)))));
}

/** Under its button, and inside the window. */
function placeMenu(event) {
  if (event.newState !== "open") return;
  const box = event.target.previousElementSibling.getBoundingClientRect();
  event.target.style.left = `${Math.min(box.left, innerWidth - 260)}px`;
  event.target.style.top = `${box.bottom + 4}px`;
}

export const isMac = /Mac|iP/.test(navigator.platform);
export const shortcut = (keys) => (isMac ? keys.replace("Mod+", "⌘").replace("Shift+", "⇧") : keys.replace("Mod", "Ctrl"));

/** Answers whether the text is on the clipboard now. */
export async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyByHand(text);
  }
}

/** For pages without https, and browsers that keep the clipboard to themselves. */
function copyByHand(text) {
  const field = Object.assign(document.createElement("textarea"), { value: text, readOnly: true });
  field.style.cssText = "position: fixed; opacity: 0";
  // Behind an open dialog nothing can be selected.
  (document.querySelector("dialog[open]") ?? document.body).append(field);
  const focused = document.activeElement;
  field.select();
  const done = document.execCommand("copy");
  field.remove();
  focused?.focus();
  return done;
}
