// Never runs. It only has to compile, as code that uses the package would.
import { frameToSvg, standaloneHtml } from "rivlet-web/export";
import { RivletPlayer as InlinePlayer } from "rivlet-web/inline";
import { type RivletInfo, type RivletOptions, RivletPlayer, setWasmUrl } from "rivlet-web";
import type { RivletElement } from "rivlet-web/element";
import compass from "../../demo/animations/compass.rivlet.json";
import bookmark from "../../demo/animations/bookmark.rivlet.json";

const canvas = document.createElement("canvas");
const options: RivletOptions = { canvas, data: compass, fit: "cover", alignment: "topLeft", inputs: { isHovered: true, level: 2 } };
export const player: RivletPlayer = new RivletPlayer(options);
export const same: InlinePlayer = new InlinePlayer({ canvas, data: bookmark, onStateChange: (state, from) => from.fire(state) });
export const info: RivletInfo | null = player.info;
setWasmUrl(new URL("https://example.com/rivlet-player.wasm"));

const element = document.querySelector("rivlet-player");
if (element) element.data = bookmark;
export const typed: RivletElement | null = element;
export const files: string[] = [frameToSvg(new Uint8Array(), { prefix: "a" }), standaloneHtml({ document: "{}", script: "", wasm: new Uint8Array() })];

// @ts-expect-error there is no such way to fit
player.setLayout("stretch");
// @ts-expect-error a document has an artboard
player.setLayout("fill"), new RivletPlayer({ canvas, data: { version: 1 } });
