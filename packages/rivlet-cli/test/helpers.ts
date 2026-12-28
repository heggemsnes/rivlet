/** What the tests share: files to work on, a way to run the command, and a reader for its pictures. */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { crc32, inflateSync } from "node:zlib";
import { color, fill, float, lottie, moving, path, rect, riv, shapes, text, uint, zip } from "../../rivlet-migrate/test/fixtures.js";

export const CLI = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
export const RUNTIMES = ["node", "bun"] as const;
export const demo = (name: string): string => fileURLToPath(new URL(`../../../demo/animations/${name}.rivlet.json`, import.meta.url));
export const DEMOS = ["bell", "bookmark", "compass", "paper-plane", "rocket", "spark", "theme-orb", "vinyl"];

export type Ran = { status: number | null; stdout: Buffer; out: string; err: string };
export function run(runtime: string, args: string[], input?: string | Uint8Array): Ran {
  const { status, stdout, stderr } = spawnSync(runtime, [CLI, ...args], { input, maxBuffer: 1 << 26 });
  return { status, stdout, out: stdout.toString(), err: stderr.toString() };
}

export const SVG = '<svg viewBox="0 0 40 20"><rect id="Box" width="20" height="20" fill="#f00"/><path id="Line" d="M25 10h10" stroke="#00f"/><text>no</text></svg>';
/** A red box that moves to the right in a second. */
export const LOTTIE = lottie([shapes([rect(0, 0, 40, 40), fill(1, 0, 0)], { nm: "Box", ks: { p: moving([[0, [0, 0]], [60, [60, 0]]]) } })]);
export const DOT_LOTTIE = zip({ "manifest.json": { animations: [{ id: "a" }] }, "animations/a.json": LOTTIE });
/** A Lottie with something that cannot come along. */
export const WITH_TEXT = lottie([{ ty: 5, nm: "Title", ip: 0, op: 60, st: 0, ks: {} }, shapes([{ ty: "sh", ks: { a: 0, k: path([[0, 0], [50, 0], [50, 50]]) } }, fill(0, 0, 0)])]);
/** A red box of 40 × 20 in the middle of 200 × 100. */
export const RIVE = riv([
  [23],
  [1, { 4: text("Icon"), 7: float(200), 8: float(100) }],
  [3, { 4: text("Box"), 5: uint(0), 13: float(100), 14: float(50) }],
  [7, { 5: uint(1), 20: float(40), 21: float(20) }],
  [20, { 5: uint(1) }],
  [18, { 5: uint(3), 37: color(0xffff0000) }],
  [31, { 55: text("idle"), 56: uint(60), 57: uint(60) }],
]);

export type Picture = { width: number; height: number; channels: number; at(x: number, y: number): number[]; colors: number };

/** Reads a PNG, and checks it more strictly than most readers do. */
export function readPng(file: Uint8Array): Picture {
  const bytes = Buffer.from(file);
  if (bytes.toString("latin1", 0, 8) !== "\x89PNG\r\n\x1a\n") throw new Error("not a PNG");
  const chunks: Record<string, Buffer> = {};
  let at = 8;
  while (at < bytes.length) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString("latin1", at + 4, at + 8);
    if (crc32(bytes.subarray(at + 4, at + 8 + length)) !== bytes.readUInt32BE(at + 8 + length)) throw new Error(`wrong checksum in ${type}`);
    chunks[type] = bytes.subarray(at + 8, at + 8 + length);
    at += length + 12;
  }
  const { IHDR, IDAT, IEND } = chunks;
  if (!IHDR || !IDAT || !IEND || at !== bytes.length) throw new Error("incomplete");
  const [width, height, channels] = [IHDR.readUInt32BE(0), IHDR.readUInt32BE(4), IHDR[9] === 6 ? 4 : 3];
  const stride = width * channels;
  const rows = inflateSync(IDAT);
  if (rows.length !== height * (stride + 1)) throw new Error("wrong length");
  const pixels = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    if (rows[y * (stride + 1)] !== 2) throw new Error("another filter than expected");
    for (let x = 0; x < stride; x++) pixels[y * stride + x] = rows[y * (stride + 1) + 1 + x]! + (y ? pixels[(y - 1) * stride + x]! : 0);
  }
  const pixel = (x: number, y: number): number[] => [...pixels.subarray(y * stride + x * channels, y * stride + (x + 1) * channels)];
  const seen = new Set<string>();
  for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) seen.add(pixel(x, y).join());
  return { width, height, channels, at: pixel, colors: seen.size };
}

export const readJson = (file: string): any => JSON.parse(readFileSync(file, "utf8"));
