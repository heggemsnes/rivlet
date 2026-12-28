// The script of the pages that `standaloneHtml` writes. It is bundled with the player into the one
// file `dist/standalone.js`. Hover, a click and visibility come by themselves, and every input that
// nothing else would set gets a control under the drawing.

import { hostInputs, listenedInputs, type RivletDocument } from "./document.js";
import { setWasmUrl } from "./engine.js";
import { RivletPlayer } from "./player.js";

type Input = { name: string; type: "bool" | "number" | "trigger"; default?: boolean | number };

const textOf = (id: string): string => document.getElementById(id)!.textContent!;

setWasmUrl(`data:application/wasm;base64,${textOf("wasm")}`);
const doc = JSON.parse(textOf("document")) as RivletDocument;
const player = new RivletPlayer({ canvas: document.querySelector("canvas")!, data: doc, playWhenVisible: hostInputs(doc).includes("Visible") });
// For whoever opens the console, and for tests.
Object.assign(window, { rivlet: player });

const form = document.querySelector("form")!;
form.addEventListener("submit", (event) => event.preventDefault());
const driven = new Set([...hostInputs(doc), ...listenedInputs(doc)]);
for (const input of (doc.stateMachine as { inputs?: Input[] } | undefined)?.inputs ?? []) {
  if (!driven.has(input.name)) form.append(control(input));
}

function control({ name, type, default: start }: Input): HTMLElement {
  if (type === "trigger") {
    const button = Object.assign(document.createElement("button"), { type: "button", textContent: name });
    button.addEventListener("click", () => player.fire(name));
    return button;
  }
  const label = document.createElement("label");
  const field = document.createElement("input");
  if (type === "bool") {
    Object.assign(field, { type: "checkbox", checked: Boolean(start) });
    field.addEventListener("change", () => player.setBool(name, field.checked));
    label.append(field, name);
  } else {
    Object.assign(field, { type: "number", step: "any", value: start ?? 0 });
    field.addEventListener("input", () => { if (Number.isFinite(field.valueAsNumber)) player.setNumber(name, field.valueAsNumber); });
    label.append(name, field);
  }
  return label;
}
