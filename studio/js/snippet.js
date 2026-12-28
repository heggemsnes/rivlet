// Writes the code that puts a document on a page, with its inputs connected. Knows nothing about the
// screen. `roles` says who sets each input: see `rolesOf`.
import { slug } from "./model.js";

const VERSION = "0.1";
export const SCRIPT_URL = `https://cdn.jsdelivr.net/npm/rivlet-web@${VERSION}/dist/rivlet.js`;

/** Names that the React code uses itself, and words that JavaScript keeps for its own. */
const TAKEN = new Set(["animation", "card", "player", "Rivlet", "await", "break", "case", "catch", "class", "const", "continue", "debugger", "default",
  "delete", "do", "else", "enum", "export", "extends", "false", "finally", "for", "function", "if", "implements", "import", "in", "instanceof",
  "interface", "let", "new", "null", "package", "private", "protected", "public", "return", "static", "super", "switch", "this", "throw", "true",
  "try", "typeof", "var", "void", "while", "with", "yield"]);

const free = (name, more) => (TAKEN.has(name) ? name + more : name);

export const fileName = (doc) => `${slug(doc.name ?? "") || "untitled"}.rivlet.json`;

function componentName(doc) {
  const words = slug(doc.name ?? "").split("-").filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join("");
  return free(/^[A-Z]/.test(words) ? words : `Animation${words}`, "Animation");
}

/** An input's name as a property in JavaScript. `used` keeps two of them from becoming the same. */
function propName(name, used) {
  const plain = name.replace(/[^\w]+(\w?)/g, (_, c) => c.toUpperCase()).replace(/^\d+/, "");
  let prop = free(plain ? plain[0].toLowerCase() + plain.slice(1) : "value", "Value");
  for (let n = 2; used.has(prop); n++) prop = `${prop.replace(/\d+$/, "")}${n}`;
  used.add(prop);
  return prop;
}

/**
 * Who sets the inputs. `host` are those that the player sets on the page's behalf, and `listened`
 * those that the document's own listeners set. The rest is up to the page.
 */
export function rolesOf(doc, host, listened) {
  const rest = (doc.stateMachine?.inputs ?? []).filter((i) => !host.includes(i.name) && !listened.has(i.name));
  return {
    hover: host.includes("isHovered"),
    visible: host.includes("Visible"),
    triggers: rest.filter((i) => i.type === "trigger"),
    values: rest.filter((i) => i.type !== "trigger"),
  };
}

const quoted = (name) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name));

export function reactSnippet(doc, { hover, visible, triggers, values }) {
  const used = new Set();
  const props = values.map((i) => ({ input: i.name, prop: propName(i.name, used), type: i.type === "bool" ? "boolean" : "number", start: i.default ?? (i.type === "bool" ? false : 0) }));

  const lines = [];
  if (hover || triggers.length) lines.push(`import { useRef } from "react";`);
  lines.push(`import { Rivlet${triggers.length ? ", type RivletHandle" : ""} } from "rivlet-web/react";`, `import animation from "./${fileName(doc)}";`, "");

  const taken = props.length ? `{ ${props.map((p) => `${p.prop} = ${p.start}`).join(", ")} }: { ${props.map((p) => `${p.prop}?: ${p.type}`).join("; ")} }` : "";
  lines.push(`export function ${componentName(doc)}(${taken}) {`);
  if (hover) lines.push("  const card = useRef<HTMLElement>(null);");
  if (triggers.length) lines.push("  const player = useRef<RivletHandle>(null);");
  if (hover || triggers.length) lines.push("");

  const attributes = ["data={animation}"];
  if (triggers.length) attributes.unshift("ref={player}");
  if (hover) attributes.push("hoverTarget={card}");
  if (visible) attributes.push("playWhenVisible", "visibleDelay={300}");
  if (props.length) attributes.push(`inputs={{ ${props.map((p) => (p.prop === p.input ? p.prop : `${quoted(p.input)}: ${p.prop}`)).join(", ")} }}`);
  const element = (indent) => {
    const line = `${indent}<Rivlet ${attributes.join(" ")} />`;
    return line.length <= 88 ? [line] : [`${indent}<Rivlet`, ...attributes.map((a) => `${indent}  ${a}`), `${indent}/>`];
  };
  const buttons = triggers.flatMap((t) => [
    `      <button type="button" onClick={() => player.current?.fire(${JSON.stringify(t.name)})}>`,
    `        ${/^[\w ]+$/.test(t.name) ? t.name : `{${JSON.stringify(t.name)}}`}`,
    "      </button>",
  ]);
  if (hover) lines.push("  return (", "    <article ref={card}>", ...element("      "), ...buttons, "    </article>", "  );");
  else if (buttons.length) lines.push("  return (", "    <>", ...element("      "), ...buttons, "    </>", "  );");
  else if (element("  ").length === 1) lines.push(`  return ${element("")[0]};`);
  else lines.push("  return (", ...element("    "), "  );");
  return [...lines, "}", ""].join("\n");
}

const escapeHtml = (text) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export function htmlSnippet(doc, { hover, visible, triggers, values }) {
  const attributes = [`src="${fileName(doc)}"`];
  if (hover) attributes.push('hover-target=".card"');
  if (visible) attributes.push("play-when-visible", 'visible-delay="300"');
  const element = `<rivlet-player ${attributes.join(" ")}></rivlet-player>`;
  const lines = [`<script type="module" src="${SCRIPT_URL}"></script>`, ""];
  if (hover) lines.push('<article class="card">', `  ${element}`, "</article>");
  else lines.push(element);
  for (const [i, t] of triggers.entries()) lines.push(`<button type="button" id="fire-${i + 1}">${escapeHtml(t.name)}</button>`);
  if (!triggers.length && !values.length) return `${lines.join("\n")}\n`;

  const text = (name) => JSON.stringify(name).replace(/</g, "\\u003c");
  lines.push("", '<script type="module">', '  await customElements.whenDefined("rivlet-player");', '  const player = document.querySelector("rivlet-player");');
  for (const v of values) lines.push(`  player.${v.type === "bool" ? "setBool" : "setNumber"}(${text(v.name)}, ${v.default ?? (v.type === "bool" ? false : 0)});`);
  for (const [i, t] of triggers.entries()) lines.push(`  document.querySelector("#fire-${i + 1}").addEventListener("click", () => player.fire(${text(t.name)}));`);
  return `${[...lines, "</script>"].join("\n")}\n`;
}
