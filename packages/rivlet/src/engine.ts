// The engine is one small wasm module, loaded once and shared by every player on the page.

import { VERSION } from "./rv2d.js";

/** What `rivlet-player.wasm` exports. `wasm/exports.blood` explains each of them. */
export type Engine = {
  memory: WebAssembly.Memory;
  rivlet_abi(): number;
  rivlet_alloc(size: number): number;
  rivlet_free(at: number, size: number): void;
  rivlet_load_json(at: number, length: number): bigint;
  rivlet_destroy(handle: bigint): void;
  rivlet_ok(handle: bigint): number;
  rivlet_set_bool(handle: bigint, at: number, length: number, value: number): number;
  rivlet_set_number(handle: bigint, at: number, length: number, value: number): number;
  rivlet_fire_trigger(handle: bigint, at: number, length: number): number;
  rivlet_pointer_event(handle: bigint, kind: number, x: number, y: number): void;
  rivlet_has_listeners(handle: bigint): number;
  rivlet_step(handle: bigint, ms: number): number;
  rivlet_render(handle: bigint): number;
  rivlet_cmd_ptr(handle: bigint): number;
  rivlet_artboard_width(handle: bigint): number;
  rivlet_artboard_height(handle: bigint): number;
  rivlet_state_index(handle: bigint): number;
  rivlet_state_info_json(handle: bigint): void;
  rivlet_text_ptr(handle: bigint): number;
  rivlet_text_len(handle: bigint): number;
};

let source: (() => string | URL) | undefined;
let chosen = false;
let engine: Promise<Engine> | undefined;

/** Says where the wasm file is. Only needed to host it somewhere of your own. */
export function setWasmUrl(url: string | URL): void {
  source = () => url;
  chosen = true;
  engine = undefined;
}

/** What an entry point brings with it. An address of the page's own comes first, whatever the order. */
export function provideWasm(from: () => string | URL, embedded: boolean): void {
  if (!chosen && (embedded || !source)) source = from;
}

/** Fetches the engine ahead of the first player. Safe to call many times. */
export function loadEngine(): Promise<Engine> {
  engine ??= instantiate().catch((error: unknown) => {
    engine = undefined; // so that the next player can try again
    throw error;
  });
  return engine;
}

async function instantiate(): Promise<Engine> {
  if (!source) throw new Error("rivlet: there is no wasm module. Call setWasmUrl first.");
  const url = String(source());
  const bytes = url.startsWith("data:") ? decode(url) : await download(url);
  const { instance } = await WebAssembly.instantiate(bytes);
  const exports = instance.exports as unknown as Engine;
  if (exports.rivlet_abi() !== VERSION) throw new Error("rivlet: the wasm file is from another version");
  return exports;
}

/** Not `fetch`, which a content security policy may refuse for a data address. */
function decode(url: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), (c) => c.charCodeAt(0));
}

async function download(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  const bytes = await response.arrayBuffer();
  // Dev servers often answer a missing file with their index page. Not `instantiateStreaming`: it
  // refuses servers that send wasm with the wrong type.
  const magic = bytes.byteLength > 4 ? new DataView(bytes).getUint32(0) : 0;
  if (response.ok && magic === 0x0061736d) return bytes;
  throw new Error(
    `rivlet: no wasm module at ${url} (${response.status}). The bundler did not copy it. Import from "rivlet-web/inline" or "rivlet-web/react/inline" instead, which need no copying, or call setWasmUrl.`,
  );
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Lends `text` to `use` as pointer and length in the engine's memory. */
export function lend<T>(wasm: Engine, text: string, use: (at: number, length: number) => T): T {
  const bytes = encoder.encode(text);
  const at = wasm.rivlet_alloc(bytes.length) >>> 0;
  new Uint8Array(wasm.memory.buffer, at, bytes.length).set(bytes);
  try {
    return use(at, bytes.length);
  } finally {
    wasm.rivlet_free(at, bytes.length);
  }
}

export function readText(wasm: Engine, handle: bigint): string {
  const at = wasm.rivlet_text_ptr(handle) >>> 0;
  return decoder.decode(new Uint8Array(wasm.memory.buffer, at, wasm.rivlet_text_len(handle)));
}
