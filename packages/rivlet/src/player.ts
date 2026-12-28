import { hasInput, hostInputs, type RivletDocument } from "./document.js";
import { type Engine, lend, loadEngine, readText } from "./engine.js";
import { draw, place, type RivletAlignment, type RivletFit } from "./rv2d.js";

export type RivletInputs = Record<string, boolean | number>;

export type RivletOptions = {
  canvas: HTMLCanvasElement;
  /** Address of a `.rivlet.json` file. Give either this or `data`. */
  src?: string | undefined;
  /** The document itself, as an imported JSON file or as text. */
  data?: RivletDocument | string | undefined;
  /** Default `"contain"`. */
  fit?: RivletFit | undefined;
  /** Default `"center"`. */
  alignment?: RivletAlignment | undefined;
  /** With `false` it shows the first frame and waits for `play()`. */
  autoplay?: boolean | undefined;
  /**
   * Hovering the canvas sets `isHovered` and clicking it fires `clickTrigger`, if the document has
   * those inputs and no listener of its own for them. Default `true`.
   */
  autoInteract?: boolean | undefined;
  /** An element, such as the card around the canvas, that sets `isHovered` instead of the canvas. */
  hoverTarget?: HTMLElement | null | undefined;
  /** Values for bools and numbers. An input that is named here is not driven by the pointer. */
  inputs?: RivletInputs | undefined;
  /**
   * Waits until the canvas scrolls into view, and then sets `visibleInput`. A document without that
   * input is held at its first frame until then.
   */
  playWhenVisible?: boolean | undefined;
  /** Default `"Visible"`. */
  visibleInput?: string | undefined;
  /** Milliseconds from when it is in view. Default 0. */
  visibleDelay?: number | undefined;
  /** How much of the canvas must be in view, from 0 to 1. Default 0.1. */
  visibleThreshold?: number | undefined;
  /** `"auto"` jumps to the resting pose for people who prefer less motion. `"ignore"` plays anyway. */
  reducedMotion?: "auto" | "ignore" | undefined;
  onLoad?: ((player: RivletPlayer) => void) | undefined;
  /** Without it, errors go to the console. */
  onError?: ((error: unknown) => void) | undefined;
  /** Called with the id of each state the animation enters, the first one included. */
  onStateChange?: ((state: string, player: RivletPlayer) => void) | undefined;
};

export type RivletInfo = {
  state: string;
  name: string;
  timeline: string | null;
  /** Milliseconds of timeline played in this state. */
  clock: number;
  moving: boolean;
  blend: { from: string; progress: number } | null;
  inputs: Record<string, boolean | number>;
};

/** Pointer events by the engine's numbers for them. */
const POINTER = { pointermove: 0, pointerenter: 0, pointerleave: 1, pointercancel: 1, pointerdown: 2, pointerup: 3 } as const;

/** The styles that a player has given a canvas, so that the next document can replace them. */
const styled = new WeakMap<HTMLCanvasElement, ("aspectRatio" | "width" | "maxWidth")[]>();

/**
 * One animation on one canvas. Give the canvas its size with CSS; the player follows it and the
 * screen's pixel density. It only uses frames while something moves and the canvas is in view.
 */
export class RivletPlayer {
  /** Resolves when the first frame is drawn, and rejects if loading fails. */
  readonly ready: Promise<void>;
  /** How many frames it has drawn, for measuring. */
  frames = 0;
  /** The artboard's size. Undefined until loaded. */
  width: number | undefined;
  height: number | undefined;

  readonly #canvas: HTMLCanvasElement;
  readonly #ctx: CanvasRenderingContext2D;
  #options: RivletOptions;
  #wasm!: Engine;
  #handle = 0n;
  readonly #gradients = new Map<number, CanvasGradient>();
  /** Inputs that were set before the file had loaded, in order. */
  #early: (() => void)[] = [];
  /** The inputs that the pointer drives on the document's behalf. */
  #host: string[] = [];
  /** The latest of `setInputs`. */
  #given: RivletInputs = {};
  #hoverEvents: AbortController | undefined;
  #hovered = false;
  #sized = false;
  #frame = 0;
  #last = 0;
  #state = -1;
  #inView = true;
  #paused: boolean;
  #destroyed = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #undo = new AbortController();
  readonly #observers: { disconnect(): void }[] = [];
  readonly #calm = matchMedia("(prefers-reduced-motion: reduce)");

  constructor(options: RivletOptions) {
    this.#options = options;
    this.#canvas = options.canvas;
    this.#ctx = options.canvas.getContext("2d")!;
    this.#paused = options.autoplay === false;
    if (options.inputs) this.setInputs(options.inputs);
    this.ready = this.#load();
    this.ready.catch((error: unknown) => {
      if (!this.#destroyed) this.#report(error);
    });
  }

  async #load(): Promise<void> {
    const { src, data } = this.#options;
    const text = data === undefined ? this.#fetch(src) : typeof data === "string" ? data : JSON.stringify(data);
    const [wasm, json] = await Promise.all([loadEngine(), text]);
    if (this.#destroyed) return;
    this.#wasm = wasm;
    this.#handle = lend(wasm, json, wasm.rivlet_load_json);
    if (!wasm.rivlet_ok(this.#handle)) {
      const why = readText(wasm, this.#handle);
      wasm.rivlet_destroy(this.#handle);
      this.#handle = 0n;
      throw this.#error(why);
    }
    this.width = wasm.rivlet_artboard_width(this.#handle);
    this.height = wasm.rivlet_artboard_height(this.#handle);
    this.#shape();
    const doc: RivletDocument = typeof data === "object" ? data : JSON.parse(json);
    if (this.#options.autoInteract !== false) this.#host = hostInputs(doc);
    this.#hover();
    if (this.#options.playWhenVisible) this.#awaitView(hasInput(doc, this.#visibleInput, "bool"));
    for (const set of this.#early.splice(0)) set();
    this.#watch();
    this.resize();
    this.#options.onLoad?.(this);
  }

  async #fetch(src: string | undefined): Promise<string> {
    if (!src) throw this.#error("there is neither src nor data");
    const response = await fetch(src, { signal: this.#undo.signal });
    if (!response.ok) throw this.#error(`${response.status}`);
    return response.text();
  }

  #error(why: string): Error {
    return new Error(`rivlet: ${this.#options.src ?? "document"}: ${why}`);
  }

  #report(error: unknown): void {
    (this.#options.onError ?? console.error)(error);
  }

  // ── Around the canvas ──────────────────────────────────────────────────────────────────────────

  #watch(): void {
    const { signal } = this.#undo;
    const size = new ResizeObserver(() => this.resize());
    size.observe(this.#canvas);
    const view = new IntersectionObserver((entries) => {
      this.#inView = entries.at(-1)!.isIntersecting;
      if (this.#inView) this.#wake();
    });
    view.observe(this.#canvas);
    this.#observers.push(size, view);
    this.#calm.addEventListener("change", () => this.#wake(), { signal });
    this.#watchDensity();
    this.#canvas.addEventListener("click", () => {
      if (this.#drives("clickTrigger")) this.fire("clickTrigger");
    }, { signal });

    if (!this.#wasm.rivlet_has_listeners(this.#handle)) return;
    for (const [type, kind] of Object.entries(POINTER)) {
      this.#canvas.addEventListener(type, (event) => {
        const { x, y } = this.toArtboard((event as PointerEvent).clientX, (event as PointerEvent).clientY);
        this.#call(() => this.#wasm.rivlet_pointer_event(this.#handle, kind, x, y));
        // The pointer may leave the canvas and still be on the card around it.
        if (this.#options.hoverTarget && this.#hovered) this.setBool("isHovered", true);
        this.#wake();
      }, { signal, passive: true });
    }
  }

  /** The pixel density changes without the size when a window moves to another screen. */
  #watchDensity(): void {
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener("change", () => {
      this.resize();
      this.#watchDensity();
    }, { signal: this.#undo.signal, once: true });
  }

  /** Whether the pointer should set this input. Values from `inputs` come first. */
  #drives(name: string): boolean {
    return this.#host.includes(name) && !(name in this.#given);
  }

  /** Changes which element sets `isHovered`. With `null` it is the canvas again. */
  setHoverTarget(target: HTMLElement | null | undefined): void {
    if ((target ?? null) === (this.#options.hoverTarget ?? null)) return;
    this.#options = { ...this.#options, hoverTarget: target };
    if (this.#handle) this.#hover();
  }

  #hover(): void {
    this.#hoverEvents?.abort();
    this.#hoverEvents = new AbortController();
    const { signal } = this.#hoverEvents;
    const target = this.#options.hoverTarget;
    const element = target ?? this.#canvas;
    let [pointer, focus] = [false, false];
    const update = (): void => {
      if (this.#hovered === (pointer || focus)) return;
      this.#hovered = pointer || focus;
      // A target is asked for by name, so it counts even if the document listens for itself.
      if (target ? !("isHovered" in this.#given) : this.#drives("isHovered")) this.setBool("isHovered", this.#hovered);
    };
    element.addEventListener("pointerenter", () => { pointer = true; update(); }, { signal });
    element.addEventListener("pointerleave", () => { pointer = false; update(); }, { signal });
    // Someone who comes to a card with the keyboard sees the same as with the pointer.
    element.addEventListener("focusin", (event) => { focus = (event.target as Element).matches(":focus-visible"); update(); }, { signal });
    element.addEventListener("focusout", () => { focus = false; update(); }, { signal });
    // It may have been there since before the file had loaded.
    pointer = matchMedia("(hover: hover)").matches && element.matches(":hover");
    update();
  }

  get #visibleInput(): string {
    return this.#options.visibleInput ?? "Visible";
  }

  #awaitView(hasInput: boolean): void {
    const { visibleDelay = 0, visibleThreshold = 0.1 } = this.#options;
    if (!hasInput) this.#paused = true;
    const arrival = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      arrival.disconnect();
      this.#timer = setTimeout(() => (hasInput ? this.setBool(this.#visibleInput, true) : this.play()), visibleDelay);
    }, { threshold: visibleThreshold });
    arrival.observe(this.#canvas);
    this.#observers.push(arrival);
  }

  /** From a point in the window, as in `event.clientX`, to a point on the artboard. */
  toArtboard(clientX: number, clientY: number): { x: number; y: number } {
    const box = this.#canvas.getBoundingClientRect();
    const p = place(this.width!, this.height!, box.width, box.height, this.#options.fit, this.#options.alignment);
    return { x: (clientX - box.left - p.x) / p.sx, y: (clientY - box.top - p.y) / p.sy };
  }

  // ── Inputs. They answer whether the document has that input, or `true` while it is still loading ──

  setBool(name: string, value: boolean): boolean {
    return this.#input((w, h) => lend(w, name, (at, n) => w.rivlet_set_bool(h, at, n, value ? 1 : 0)));
  }

  setNumber(name: string, value: number): boolean {
    return this.#input((w, h) => lend(w, name, (at, n) => w.rivlet_set_number(h, at, n, value)));
  }

  fire(name: string): boolean {
    return this.#input((w, h) => lend(w, name, (at, n) => w.rivlet_fire_trigger(h, at, n)));
  }

  /** Sets the bools and numbers that differ from the last call. */
  setInputs(inputs: RivletInputs = {}): void {
    const before = this.#given;
    this.#given = { ...inputs };
    for (const [name, value] of Object.entries(inputs)) {
      if (before[name] === value) continue;
      this.#input((w, h) => {
        const found = lend(w, name, (at, n) => (typeof value === "number" ? w.rivlet_set_number(h, at, n, value) : w.rivlet_set_bool(h, at, n, value ? 1 : 0)));
        if (!found) console.warn(`rivlet: ${this.#options.src ?? "the document"} has no ${typeof value === "number" ? "number" : "bool"} input "${name}"`);
        return found;
      });
    }
  }

  #input(set: (wasm: Engine, handle: bigint) => number): boolean {
    if (this.#destroyed) return false;
    if (!this.#handle) {
      this.#early.push(() => set(this.#wasm, this.#handle));
      return true;
    }
    const found = this.#call(() => set(this.#wasm, this.#handle)) === 1;
    if (found) this.#wake();
    return found;
  }

  /** The state, its progress and the inputs, for inspectors. `null` until loaded. */
  get info(): RivletInfo | null {
    if (!this.#handle) return null;
    this.#wasm.rivlet_state_info_json(this.#handle);
    return JSON.parse(readText(this.#wasm, this.#handle)) as RivletInfo;
  }

  /** Whether frames are being asked for right now. */
  get running(): boolean {
    return this.#frame !== 0;
  }

  play(): void {
    this.#paused = false;
    this.#wake();
  }

  pause(): void {
    this.#paused = true;
    this.#sleep();
  }

  destroy(): void {
    this.#destroyed = true;
    this.#sleep();
    clearTimeout(this.#timer);
    this.#undo.abort();
    this.#hoverEvents?.abort();
    for (const o of this.#observers) o.disconnect();
    if (this.#handle) this.#wasm.rivlet_destroy(this.#handle);
    this.#handle = 0n;
  }

  // ── Size ───────────────────────────────────────────────────────────────────────────────────────

  /** Changes how the artboard sits in the canvas. */
  setLayout(fit?: RivletFit, alignment?: RivletAlignment): void {
    this.#options = { ...this.#options, fit, alignment };
    this.#render();
  }

  #style(name: "aspectRatio" | "width" | "maxWidth", value: string): void {
    this.#canvas.style[name] = value;
    styled.set(this.#canvas, [...(styled.get(this.#canvas) ?? []), name]);
  }

  /** The artboard decides the height when CSS only gives the width, and the other way round. */
  #shape(): void {
    const { style } = this.#canvas;
    for (const name of styled.get(this.#canvas) ?? []) style[name] = "";
    styled.delete(this.#canvas);
    if (!style.aspectRatio) this.#style("aspectRatio", `${this.width} / ${this.height}`);
  }

  /**
   * Without a size from CSS, a canvas is as large as its pixels, and would grow each time it was
   * measured. Such a canvas gets the size an image would: its own, but never wider than what it is in.
   */
  #sizeLikeImage(): void {
    const canvas = this.#canvas;
    const before = canvas.clientWidth;
    if (this.#sized || !before) return;
    this.#sized = true;
    canvas.width = before > 1 ? 1 : 2;
    if (canvas.clientWidth === before) return;
    this.#style("width", `${this.width}px`);
    this.#style("maxWidth", "100%");
  }

  /** Matches the canvas to its size on screen. Runs by itself when that changes. */
  resize(): void {
    if (!this.#handle) return;
    this.#sizeLikeImage();
    const density = globalThis.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(this.#canvas.clientWidth * density));
    const height = Math.max(1, Math.round(this.#canvas.clientHeight * density));
    // Setting the size clears the canvas, even to the same size.
    if (this.#canvas.width !== width) this.#canvas.width = width;
    if (this.#canvas.height !== height) this.#canvas.height = height;
    this.#render();
    this.#wake();
  }

  // ── The loop. `rivlet_step` says when nothing moves any more; then it stops until an input changes ──

  #wake(): void {
    if (this.#frame || this.#paused || !this.#inView || !this.#handle) return;
    this.#last = 0;
    this.#frame = requestAnimationFrame(this.#tick);
  }

  #sleep(): void {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
  }

  #tick = (now: number): void => {
    this.#frame = 0;
    // A long gap means that the tab was hidden or the page was busy. Go on from where it was.
    const gap = this.#last ? now - this.#last : 0;
    this.#last = now;
    const moving = this.#calm.matches && this.#options.reducedMotion !== "ignore" ? this.#settle() : this.#step(gap > 250 ? 16 : gap);
    this.#render();
    if (moving && this.#inView && !this.#paused) this.#frame = requestAnimationFrame(this.#tick);
  };

  /** For people who prefer less motion: jump to where the animation comes to rest, and stay there. */
  #settle(): boolean {
    // Loops never rest, so stop after a while.
    for (let i = 0; i < 20 && this.#step(i ? 250 : 0); i++);
    return false;
  }

  #step(ms: number): boolean {
    const moving = this.#call(() => this.#wasm.rivlet_step(this.#handle, ms)) === 1;
    if (!this.#handle) return false;
    const state = this.#wasm.rivlet_state_index(this.#handle);
    if (state !== this.#state) {
      this.#state = state;
      this.#options.onStateChange?.(this.info!.state, this);
    }
    return moving && this.#handle !== 0n;
  }

  #render(): void {
    if (!this.#handle) return;
    this.frames++;
    this.#call(() => {
      const { width, height } = this.#canvas;
      const ctx = this.#ctx;
      const bytes = this.#wasm.rivlet_render(this.#handle);
      const p = place(this.width!, this.height!, width, height, this.#options.fit, this.#options.alignment);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.save();
      ctx.setTransform(p.sx, 0, 0, p.sy, p.x, p.y);
      ctx.beginPath();
      ctx.rect(0, 0, this.width!, this.height!);
      ctx.clip();
      // Rendering can grow the memory, which moves both the buffer and the frame. So ask after it.
      draw(ctx, this.#wasm.memory.buffer, this.#wasm.rivlet_cmd_ptr(this.#handle) >>> 0, bytes, this.#gradients);
      ctx.restore();
    });
  }

  /** A fault inside the engine ends this player only. The others on the page go on. */
  #call<T>(work: () => T): T | undefined {
    try {
      return work();
    } catch (error) {
      this.destroy();
      this.#report(error);
      return undefined;
    }
  }
}
