// What lies on the canvas in Preview: the active state, the blend, and a control for each input.
import { h, render } from "./dom.js";
import { liveControl } from "./machine.js";
import * as store from "./store.js";
import { iconButton } from "./ui.js";

const hud = document.getElementById("hud");

export function drawHud() {
  const info = store.previewInfo();
  hud.hidden = !info;
  if (!info) return render(hud);
  const inputs = store.state.doc.stateMachine?.inputs ?? [];
  const host = store.hostInputs();
  render(hud,
    h("header", {},
      h("span.lamp", { "data-moving": info.moving ? "" : null }),
      h("strong", { id: "live-state" }, info.name),
      h("span.from", info.blend ? `from ${info.blend.from}` : info.moving ? "playing" : "at rest"),
      iconButton("restart", "Start again", { onclick: store.startPreview })),
    h("div.blend", { role: "progressbar", "aria-label": "Blend", "aria-valuemin": 0, "aria-valuemax": 1, "aria-valuenow": info.blend ? info.blend.progress.toFixed(2) : 1 },
      h("i", { style: `transform: scaleX(${info.blend ? info.blend.progress : 0})` })),
    inputs.map((input) => h("div.line", { key: input.name }, input.type !== "number" && h("span", input.name), liveControl(input))),
    !inputs.length && h("p.empty", "This document has no inputs."),
    host.length > 0 && h("p.empty", { key: "host" }, `The pointer drives ${host.join(" and ")} here, as the player does on a page.`));
}
