// A very small virtual DOM. Panels describe themselves from the state, and only what differs is
// touched, so a field keeps its focus and a button its press while everything around it changes.

const SVG = "http://www.w3.org/2000/svg";
const PROPERTIES = new Set(["checked", "disabled", "selected", "hidden", "readOnly", "open"]);

/**
 * `h("button.primary", { onclick }, "Save")`. `key` keeps an element with its data when a list
 * changes, and `ref` gets the element once, when it is made.
 */
export function h(spec, props, ...children) {
  if (props === null || typeof props !== "object" || Array.isArray(props) || props.tag) {
    children.unshift(props);
    props = {};
  }
  const [tag, ...classes] = spec.split(".");
  const { key, class: more, ...rest } = props;
  const name = [...classes, more].filter(Boolean).join(" ");
  return { tag, key, props: name ? { ...rest, class: name } : rest, children: flatten(children) };
}

function flatten(children, out = []) {
  for (const c of children) {
    if (c === null || c === undefined || c === false || c === true) continue;
    if (Array.isArray(c)) flatten(c, out);
    else out.push(typeof c === "object" ? c : { tag: "#text", text: String(c), props: {}, children: [] });
  }
  return out;
}

/** Makes the children of `parent` look like this. */
export function render(parent, ...children) {
  patchChildren(parent, flatten(children));
}

function create(v, parent) {
  if (v.tag === "#text") return document.createTextNode(v.text);
  const inSvg = v.tag === "svg" || parent.namespaceURI === SVG;
  const el = inSvg ? document.createElementNS(SVG, v.tag) : document.createElement(v.tag);
  update(el, { props: {} }, v);
  v.props.ref?.(el);
  return el;
}

function update(el, old, v) {
  if (v.tag === "#text") {
    if (old.text !== v.text) el.data = v.text;
    return;
  }
  for (const name in old.props) if (!(name in v.props)) set(el, name, undefined);
  for (const name in v.props) if (name !== "value" && v.props[name] !== old.props[name]) set(el, name, v.props[name]);
  patchChildren(el, v.children);
  // After the children, because a select needs its options first.
  if ("value" in v.props) setValue(el, v.props.value);
}

/** Compares with what is in the field and not with the last render: people type. */
function setValue(el, value) {
  const typing = el === document.activeElement && (el.tagName === "TEXTAREA" || el.type === "text");
  if (!typing && el.value !== String(value)) el.value = value;
}

function set(el, name, value) {
  if (name === "ref") return;
  if (name.startsWith("on") || PROPERTIES.has(name)) el[name] = value ?? (name.startsWith("on") ? null : false);
  else if (value === undefined || value === null || value === false) el.removeAttribute(name);
  else el.setAttribute(name, value === true ? "" : value);
}

/** What `render` last put in each element. */
const contents = new WeakMap();

function patchChildren(parent, next) {
  const old = contents.get(parent) ?? [];
  const keyed = new Map();
  const loose = [];
  for (const k of old) k.v.key === undefined ? loose.push(k) : keyed.set(k.v.key, k);
  const kept = new Set();
  let from = 0;
  const kids = next.map((v) => {
    let found;
    if (v.key !== undefined) {
      found = keyed.get(v.key);
    } else {
      const i = loose.findIndex((k, at) => at >= from && k.v.tag === v.tag);
      if (i >= 0) [found, from] = [loose[i], i + 1];
    }
    if (!found || found.v.tag !== v.tag || kept.has(found)) return { v, dom: create(v, parent) };
    kept.add(found);
    update(found.dom, found.v, v);
    return { v, dom: found.dom };
  });
  for (const k of old) if (!kept.has(k)) k.dom.remove();
  let place = parent.firstChild;
  for (const { dom } of kids) {
    if (dom === place) place = place.nextSibling;
    else parent.insertBefore(dom, place);
  }
  contents.set(parent, kids);
}

/**
 * Follows the pointer from a press until it is let go, at most once per frame. `move` and `end` get
 * the distance in pixels; `end` also hears whether it moved at all.
 */
export function drag(event, { move, end, threshold = 0, cursor }) {
  const [x, y] = [event.clientX, event.clientY];
  let [moved, frame, last] = [threshold === 0, 0, event];
  const apply = () => {
    frame = 0;
    move?.(last.clientX - x, last.clientY - y, last);
  };
  const undo = new AbortController();
  const { signal } = undo;
  addEventListener("pointermove", (e) => {
    if (e.pointerId !== event.pointerId) return;
    last = e;
    if (!moved && Math.hypot(e.clientX - x, e.clientY - y) < threshold) return;
    moved = true;
    frame ||= requestAnimationFrame(apply);
  }, { signal });
  const finish = (e) => {
    if (e.pointerId !== event.pointerId) return;
    if (frame) {
      cancelAnimationFrame(frame);
      apply();
    }
    undo.abort();
    document.documentElement.style.removeProperty("--drag-cursor");
    document.documentElement.classList.remove("dragging");
    end?.(moved && (last.clientX !== x || last.clientY !== y), last);
  };
  addEventListener("pointerup", finish, { signal });
  addEventListener("pointercancel", finish, { signal });
  document.documentElement.classList.add("dragging");
  if (cursor) document.documentElement.style.setProperty("--drag-cursor", cursor);
}
