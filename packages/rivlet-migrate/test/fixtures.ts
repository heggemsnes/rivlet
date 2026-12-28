/** Small files for the tests, made here byte by byte. */
import { deflateRawSync } from "node:zlib";

const utf8 = new TextEncoder();
const joined = (parts: readonly ArrayLike<number>[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};
const little = (value: number, size: number): number[] => Array.from({ length: size }, (_, i) => Math.floor(value / 256 ** i) % 256);

// .riv

const varuint = (value: number): number[] => {
  const out: number[] = [];
  for (let rest = value; ; rest = Math.floor(rest / 128)) {
    if (rest < 128) return [...out, rest];
    out.push((rest % 128) + 128);
  }
};
type Field = { kind: 0 | 1 | 2 | 3; bytes: ArrayLike<number> };
export const uint = (value: number): Field => ({ kind: 0, bytes: varuint(value) });
export const text = (value: string): Field => ({ kind: 1, bytes: [...varuint(utf8.encode(value).length), ...utf8.encode(value)] });
export const float = (value: number): Field => ({ kind: 2, bytes: new Uint8Array(new Float32Array([value]).buffer) });
export const color = (argb: number): Field => ({ kind: 3, bytes: little(argb, 4) });

/** An object of a core type, with its properties by key. */
export type Riv = readonly [type: number, properties?: Readonly<Record<number, Field>>];

/** `table` holds the properties that the file describes itself, as Rive does for newer ones. */
export function riv(objects: readonly Riv[], { table = {}, major = 7 }: { table?: Record<number, 0 | 1 | 2 | 3>; major?: number } = {}): Uint8Array {
  const keys = Object.keys(table).map(Number);
  const words: number[] = [];
  for (let i = 0; i < keys.length; i += 4) words.push(...little(keys.slice(i, i + 4).reduce((bits, key, k) => bits + table[key]! * 4 ** k, 0), 4));
  return joined([
    utf8.encode("RIVE"), varuint(major), varuint(0), varuint(4_000_000_123),
    keys.flatMap(varuint), [0], words,
    ...objects.flatMap(([type, properties = {}]) => [varuint(type), ...Object.entries(properties).flatMap(([key, field]) => [varuint(Number(key)), field.bytes]), [0]]),
  ]);
}

// .lottie

/** A ZIP archive. Its checksums are left at 0, which nothing here looks at. */
export function zip(files: Readonly<Record<string, unknown>>, { stored = false, note = "" } = {}): Uint8Array {
  const locals: Uint8Array[] = [];
  const list: Uint8Array[] = [];
  let at = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = utf8.encode(typeof content === "string" ? content : JSON.stringify(content));
    const data = stored ? raw : deflateRawSync(raw);
    const title = utf8.encode(name);
    const common = [...little(20, 2), ...little(0, 2), ...little(stored ? 0 : 8, 2), ...little(0, 4), ...little(0, 4), ...little(data.length, 4), ...little(raw.length, 4), ...little(title.length, 2)];
    // The extra field is only in the local header, as some tools write it.
    const local = joined([little(0x04034b50, 4), common, little(4, 2), title, [1, 2, 0, 0], data]);
    list.push(joined([little(0x02014b50, 4), little(20, 2), common, little(0, 2), little(0, 2), little(0, 2), little(0, 2), little(0, 4), little(at, 4), title]));
    locals.push(local);
    at += local.length;
  }
  const directory = joined(list);
  const end = [...little(0x06054b50, 4), ...little(0, 4), ...little(list.length, 2), ...little(list.length, 2), ...little(directory.length, 4), ...little(at, 4), ...little(note.length, 2)];
  return joined([...locals, directory, end, utf8.encode(note)]);
}

// Lottie JSON

type Json = Record<string, unknown>;
export const still = (k: unknown): Json => ({ a: 0, k });
/** Keyframes as [frame, value], with the same ease between all of them. */
export const moving = (keys: readonly (readonly [number, unknown])[], ease: readonly [number, number, number, number] = [0, 0, 1, 1]): Json => ({
  a: 1,
  k: keys.map(([t, s]) => ({ t, s: Array.isArray(s) ? s : [s], o: { x: [ease[0]], y: [ease[1]] }, i: { x: [ease[2]], y: [ease[3]] } })),
});

/** One second at 60 frames, 100 by 100. */
export const lottie = (layers: readonly Json[], more: Json = {}): Json => ({ v: "5.9.0", nm: "Test", w: 100, h: 100, fr: 60, ip: 0, op: 60, layers, ...more });
export const layer = (ty: number, more: Json = {}): Json => ({ ty, ip: 0, op: 60, st: 0, ks: {}, ...more });
export const shapes = (list: readonly Json[], more: Json = {}): Json => layer(4, { shapes: list, ...more });
export const rect = (x: number, y: number, w: number, h: number, r = 0): Json => ({ ty: "rc", p: still([x + w / 2, y + h / 2]), s: still([w, h]), r: still(r) });
export const fill = (r: number, g: number, b: number, more: Json = {}): Json => ({ ty: "fl", c: still([r, g, b, 1]), o: still(100), r: 1, ...more });
export const stroke = (width: unknown, more: Json = {}): Json => ({ ty: "st", c: still([0, 0, 0, 1]), o: still(100), w: typeof width === "number" ? still(width) : width, lc: 1, lj: 1, ...more });
export const path = (points: readonly (readonly [number, number])[], closed = true): Json => ({ v: points, i: points.map(() => [0, 0]), o: points.map(() => [0, 0]), c: closed });
