/** What the command line and the MCP server both do. */
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { brotliCompressSync } from "node:zlib";
import { frameToSvg, standaloneHtml } from "rivlet-web/export";
import { inspectRive, migrate, type MigrateOptions, type MigrationResult, type MigrationWarning, type SourceFormat } from "rivlet-migrate";
import { Animation, beside } from "./engine.js";
import { setInputs } from "./filmstrip.js";
import { messageOf, Problem } from "./problem.js";

// ── Files ───────────────────────────────────────────────────────────────────────────────────────

/** Reads a file, or what is piped in when `path` is "-". */
export function readInput(path: string): Buffer {
  try {
    return readFileSync(path === "-" ? 0 : path);
  } catch (error) {
    throw new Problem(`cannot read ${path}: ${reason(error)}`);
  }
}

/** Writes a file whose name has one of `endings`, so that a slip never replaces something else. */
export function writeOutput(path: string, data: string | Uint8Array, endings: readonly string[]): void {
  if (!endings.some((ending) => path.toLowerCase().endsWith(ending))) throw new Problem(`the output must be a ${endings.join(" or ")} file, not ${basename(path)}`);
  try {
    writeFileSync(path, data);
  } catch (error) {
    throw new Problem(`cannot write ${path}: ${reason(error)}`);
  }
}

const REASONS: Record<string, string> = { ENOENT: "there is no such file or folder", EISDIR: "it is a folder", EACCES: "permission denied" };
const reason = (error: unknown): string => REASONS[(error as NodeJS.ErrnoException).code ?? ""] ?? messageOf(error);

/** Without the byte order mark that some editors put first. */
const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

export const readText = (path: string): string => decode(readInput(path));

// ── What is in a document ───────────────────────────────────────────────────────────────────────

/** The parts of a valid document that a summary needs. The format allows `null` for what is left out. */
type Drawing = { nodes?: Node[] | null; timelines?: { id: string; durationMs: number; loop?: string | null; tracks?: unknown[] | null }[] | null };
type Node = { type: string; children?: Node[] | null };
type Document = Drawing & {
  name?: string | null;
  artboard: { width: number; height: number; background?: string | null };
  components?: (Drawing & { id: string })[] | null;
  stateMachine?: {
    inputs?: { name: string; type: string; default?: boolean | number | null }[] | null;
    initialState: string;
    states?: { id: string }[] | null;
    transitions?: unknown[] | null;
    listeners?: unknown[] | null;
  } | null;
};

export type Summary = {
  name: string | null;
  artboard: { width: number; height: number; background?: string };
  /** Nodes include those inside components, by type. */
  nodes: { total: number; byType: Record<string, number> };
  timelines: { id: string; durationMs: number; loop: string; tracks: number }[];
  components: { id: string; timelines: string[] }[];
  states: string[];
  initialState: string | null;
  inputs: { name: string; type: string; default?: boolean | number }[];
  transitions: number;
  listeners: number;
  bytes: { raw: number; brotli: number };
};

/** Checks a document with the engine and tells what is in it. Throws the engine's message. */
export function summarize(json: string): Summary {
  Animation.open(json);
  const doc = JSON.parse(json) as Document;
  const byType: Record<string, number> = {};
  const count = (nodes: Node[] | null | undefined): number =>
    (nodes ?? []).reduce((sum, { type, children }) => {
      byType[type] = (byType[type] ?? 0) + 1;
      return sum + 1 + count(children);
    }, 0);
  const total = [doc, ...(doc.components ?? [])].reduce((sum, { nodes }) => sum + count(nodes), 0);
  const { width, height, background } = doc.artboard;
  const machine = doc.stateMachine;
  return {
    name: doc.name ?? null,
    artboard: { width, height, ...(background && { background }) },
    nodes: { total, byType },
    timelines: (doc.timelines ?? []).map(({ id, durationMs, loop, tracks }) => ({ id, durationMs, loop: loop ?? "once", tracks: tracks?.length ?? 0 })),
    components: (doc.components ?? []).map(({ id, timelines }) => ({ id, timelines: (timelines ?? []).map((t) => t.id) })),
    states: (machine?.states ?? []).map(({ id }) => id),
    initialState: machine?.initialState ?? null,
    inputs: (machine?.inputs ?? []).map(({ name, type, default: start }) => ({ name, type, ...(start !== undefined && start !== null && { default: start }) })),
    transitions: machine?.transitions?.length ?? 0,
    listeners: machine?.listeners?.length ?? 0,
    bytes: { raw: Buffer.byteLength(json), brotli: brotliCompressSync(json).length },
  };
}

// ── Making documents ────────────────────────────────────────────────────────────────────────────

export type Migrated = Omit<MigrationResult, "document"> & { json: string };

/** Migrates Lottie or Rive, and has the engine check what came out and write it. */
export function migrateSource(source: Uint8Array | string | object, options: MigrateOptions = {}): Migrated {
  const { document, sourceFormat, warnings, stats } = migrate(source, options);
  if (options.interactive && sourceFormat === "rive") warnings.push({ code: "interactive-ignored", message: "A Rive file brings its own state machine, so `interactive` was not used." });
  try {
    return { json: Animation.open(JSON.stringify(document)).toJson(), sourceFormat, warnings, stats };
  } catch (error) {
    throw new Error(`the migrated document is not valid: ${messageOf(error)}. This is a bug in rivlet-migrate`);
  }
}

export function importSvg(svg: string): { json: string; warnings: string[] } {
  const { animation, warnings } = Animation.fromSvg(svg);
  return { json: animation.toJson(), warnings };
}

export const warningText = ({ code, message, path }: MigrationWarning): string => `${code}: ${message}${path ? ` (${path})` : ""}`;

// ── Looking into files ──────────────────────────────────────────────────────────────────────────

export type Inspection =
  | ({ format: "rivlet" } & Summary)
  /** `asRivlet` is what a migration gives. */
  | { format: SourceFormat; source?: ReturnType<typeof inspectRive>; asRivlet?: Summary; problem?: string; warnings: MigrationWarning[] };

/** Finds out what a file is from its contents, and tells what is in it. */
export function inspect(bytes: Uint8Array): Inspection {
  if (isRivlet(bytes)) return { format: "rivlet", ...summarize(decode(bytes)) };
  const isRive = decode(bytes.subarray(0, 4)) === "RIVE";
  const source = isRive ? { source: inspectRive(bytes) } : {};
  try {
    const { json, sourceFormat, warnings } = migrateSource(bytes);
    return { format: sourceFormat, ...source, asRivlet: summarize(json), warnings };
  } catch (error) {
    // What is in a `.riv` file is worth knowing even when it cannot be migrated.
    if (isRive) return { format: "rive", ...source, problem: messageOf(error), warnings: [] };
    throw error;
  }
}

function isRivlet(bytes: Uint8Array): boolean {
  try {
    const doc: unknown = JSON.parse(decode(bytes));
    return typeof doc === "object" && doc !== null && !("layers" in doc);
  } catch {
    // Text that is nearly JSON is most likely a document with a mistake, which the engine can point to.
    return /^\s*\{/.test(decode(bytes.subarray(0, 64)));
  }
}

// ── Export ──────────────────────────────────────────────────────────────────────────────────────

/** One HTML page that plays the animation, with everything inside it. */
export function toHtml(json: string): string {
  Animation.open(json);
  return standaloneHtml({ document: json, script: decode(beside("standalone.js")), wasm: beside("rivlet-player.wasm") });
}

/** One frame, `timeMs` after the start. */
export function toSvg(json: string, { timeMs = 0, hover = false }: { timeMs?: number; hover?: boolean } = {}): { svg: string; notes: string[] } {
  if (!(timeMs >= 0 && timeMs <= 600_000)) throw new Problem("the time must be from 0 to 600000 milliseconds");
  const animation = Animation.open(json);
  const notes = setInputs(animation, { hover, fire: [], inputs: {} });
  animation.play(0);
  if (timeMs > 0) animation.play(timeMs);
  return { svg: frameToSvg(animation.commands(), { title: (JSON.parse(json) as Document).name ?? "" }), notes };
}
