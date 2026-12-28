import type { RivletDocument } from "./document.js";
import { RivletPlayer, type RivletInfo, type RivletInputs } from "./player.js";
import type { RivletAlignment, RivletFit } from "./rv2d.js";
import "./wasm-url.js";

export type { RivletDocument, RivletInfo, RivletInputs };

const LAYOUT = ["fit", "alignment"];
const OTHERS = [
  "src", "autoplay", "auto-interact", "hover-target", "play-when-visible", "visible-input", "visible-delay",
  "visible-threshold", "reduced-motion", "aria-label",
];

// On a server there are no elements. The class is then never used, but importing it must work.
const Base = (globalThis.HTMLElement ?? class {}) as typeof HTMLElement;

/**
 * `<rivlet-player src="compass.rivlet.json">`. Sends the events `load`, `statechange` (with the state's
 * id in `detail`) and `error` (with the error in `detail`).
 *
 * | Attribute | |
 * |---|---|
 * | `src` | Address of a `.rivlet.json` file. Or set the property `data`. |
 * | `fit`, `alignment` | As in CSS: `contain`, `cover`, `fill`, and `center`, `topLeft` and so on. |
 * | `autoplay="false"` | Shows the first frame and waits for `play()`. |
 * | `auto-interact="false"` | The pointer does not set `isHovered` and `clickTrigger`. |
 * | `hover-target=".card"` | The closest element around it that matches sets `isHovered`. |
 * | `play-when-visible` | Waits until it scrolls into view. Also `visible-input`, `visible-delay`, `visible-threshold`. |
 * | `reduced-motion="ignore"` | Plays also for people who prefer less motion. |
 */
export class RivletElement extends Base {
  static observedAttributes = [...LAYOUT, ...OTHERS];

  #canvas: HTMLCanvasElement | undefined;
  #data: RivletDocument | string | undefined;
  #player: RivletPlayer | undefined;
  /** Inputs that were set while there was no player, such as before `src`. */
  #early: ((player: RivletPlayer) => void)[] = [];
  #starting = false;

  /** The document itself, as an imported JSON file or as text. Comes before `src`. */
  get data(): RivletDocument | string | undefined {
    return this.#data;
  }
  set data(data: RivletDocument | string | undefined) {
    this.#data = data;
    this.#restart();
  }

  get src(): string {
    return this.getAttribute("src") ?? "";
  }
  set src(src: string) {
    this.setAttribute("src", src);
  }

  /** The player inside, for everything else. `undefined` without a document, or outside the page. */
  get player(): RivletPlayer | undefined {
    return this.#player;
  }
  get info(): RivletInfo | null {
    return this.#player?.info ?? null;
  }

  setBool(name: string, value: boolean): boolean {
    return this.#do((p) => p.setBool(name, value));
  }
  setNumber(name: string, value: number): boolean {
    return this.#do((p) => p.setNumber(name, value));
  }
  fire(name: string): boolean {
    return this.#do((p) => p.fire(name));
  }
  setInputs(inputs: RivletInputs): void {
    this.#do((p) => p.setInputs(inputs));
  }
  play(): void {
    this.#do((p) => p.play());
  }
  pause(): void {
    this.#do((p) => p.pause());
  }

  #do(work: (player: RivletPlayer) => boolean | void): boolean {
    if (this.#player) return work(this.#player) ?? true;
    this.#early.push(work);
    return true;
  }

  connectedCallback(): void {
    if (!this.#canvas) {
      const root = this.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = ":host{display:block}:host([hidden]){display:none}canvas{display:block;width:100%;height:100%}";
      this.#canvas = document.createElement("canvas");
      root.append(style, this.#canvas);
    }
    // Someone may have set the property before this script had loaded. Then it hides the real one.
    if (Object.hasOwn(this, "data")) {
      const { data } = this;
      delete (this as { data?: unknown }).data;
      this.data = data;
    }
    this.#restart();
  }

  disconnectedCallback(): void {
    this.#player?.destroy();
    this.#player = undefined;
  }

  attributeChangedCallback(name: string): void {
    if (LAYOUT.includes(name)) this.#player?.setLayout(...this.#layout);
    else this.#restart();
  }

  get #layout(): [RivletFit, RivletAlignment] {
    return [(this.getAttribute("fit") ?? "contain") as RivletFit, (this.getAttribute("alignment") ?? "center") as RivletAlignment];
  }

  /** Once for all the attributes that change together. */
  #restart(): void {
    if (this.#starting) return;
    this.#starting = true;
    queueMicrotask(() => {
      this.#starting = false;
      this.#start();
    });
  }

  #start(): void {
    this.#player?.destroy();
    this.#player = undefined;
    const canvas = this.#canvas;
    if (!this.isConnected || !canvas || (this.#data === undefined && !this.src)) return;

    const label = this.getAttribute("aria-label");
    if (label) canvas.setAttribute("aria-label", label);
    else canvas.removeAttribute("aria-label");
    canvas.setAttribute(label ? "role" : "aria-hidden", label ? "img" : "true");
    canvas.removeAttribute(label ? "aria-hidden" : "role");

    const text = (name: string): string | undefined => this.getAttribute(name) ?? undefined;
    const number = (name: string): number | undefined => (this.hasAttribute(name) ? Number(text(name)) || 0 : undefined);
    const around = text("hover-target");
    const [fit, alignment] = this.#layout;
    const send = (type: string, detail?: unknown): boolean => this.dispatchEvent(new CustomEvent(type, { detail, cancelable: type === "error" }));
    this.#player = new RivletPlayer({
      canvas,
      fit,
      alignment,
      ...(this.#data === undefined ? { src: this.src } : { data: this.#data }),
      autoplay: text("autoplay") !== "false",
      autoInteract: text("auto-interact") !== "false",
      hoverTarget: around ? this.closest<HTMLElement>(around) : null,
      playWhenVisible: this.hasAttribute("play-when-visible") && text("play-when-visible") !== "false",
      visibleInput: text("visible-input"),
      visibleDelay: number("visible-delay"),
      visibleThreshold: number("visible-threshold"),
      reducedMotion: text("reduced-motion") === "ignore" ? "ignore" : "auto",
      onLoad: () => send("load"),
      onStateChange: (state) => send("statechange", state),
      onError: (error) => {
        // Handled when a listener calls `preventDefault`.
        if (send("error", error)) console.error(error);
      },
    });
    for (const work of this.#early.splice(0)) work(this.#player);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "rivlet-player": RivletElement;
  }
}

if (globalThis.customElements && !customElements.get("rivlet-player")) customElements.define("rivlet-player", RivletElement);
