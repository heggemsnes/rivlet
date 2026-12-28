#!/usr/bin/env node
/** The `rivlet` command. */
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseArgs, type ParseArgsConfig } from "node:util";
import type { MigrateOptions } from "rivlet-migrate";
import { version } from "../package.json";
import { BACKGROUNDS, DEFAULT_SIZE, renderFilmstrip, type Background } from "./filmstrip.js";
import { serve } from "./mcp.js";
import { importSvg, inspect, migrateSource, readInput, readText, summarize, toHtml, toSvg, warningText, writeOutput, type Inspection, type Summary } from "./operations.js";
import { messageOf, Problem } from "./problem.js";

const HELP = `rivlet ${version}: vector animations in an open JSON format

Usage: rivlet <command> [options]

  validate <file.rivlet.json>          Check a file, and tell what is in it
  inspect <file> [--json]              Look into a .rivlet.json, .riv, .lottie or Lottie .json file
  migrate <file.(riv|lottie|json)>     Turn a Rive or Lottie file into .rivlet.json
      -o, --output <out.rivlet.json>     "-" writes to stdout. Default: beside the source
      --interactive <hover|click|scroll> Lottie: what plays it. Default: it just plays
      --animation <id>                   dotLottie: which animation. Default: the first
      --artboard <name>                  Rive: which artboard. Default: the first
      --state-machine <name>             Rive: which state machine. Default: the first
      --json                             Report as JSON
  import-svg <file.svg>                Turn an SVG into .rivlet.json
      -o, --output <out.rivlet.json>     As above
  render <file.rivlet.json>            Draw it as PNG, or as a filmstrip when there are many times
      -o, --output <out.png>             Required. "-" writes to stdout
      --times <0,250,500>                Milliseconds after the start. Default: 0
      --size <px>                        Longest side of each frame. Default: ${DEFAULT_SIZE}
      --hover                            The pointer is over it from the start
      --fire <trigger>                   Fire a trigger at the start. Can be repeated
      --bool <name=true>                 Set an input at the start. Can be repeated
      --number <name=1>                  Set an input at the start. Can be repeated
      --bg <${BACKGROUNDS.join("|")}>  Default: light
  export <file.rivlet.json>            Make a file that needs nothing else
      -o, --output <out.html|out.svg>    A page that plays it, or one frame of it
      --time-ms <ms>                     SVG: which frame. Default: 0
      --hover                            SVG: with the pointer over it
  mcp                                  Start the MCP server on stdin and stdout

  -h, --help      This text
  -v, --version   The version

Where a file is read, "-" reads from stdin.
`;

/** The command was written wrong, as opposed to the file. */
class Misuse extends Error {}

const say = (text: string): void => void process.stdout.write(`${text}\n`);
/** For what must not get mixed into a file on stdout. */
const remark = (text: string): void => void process.stderr.write(`${text}\n`);
const asJson = (value: unknown): string => JSON.stringify(value, null, 2);

// ── Arguments ───────────────────────────────────────────────────────────────────────────────────

const OUTPUT = { output: { type: "string", short: "o" } } as const;

function read<const O extends NonNullable<ParseArgsConfig["options"]>>(args: string[], options: O) {
  let parsed;
  try {
    parsed = parseArgs({ args, options, allowPositionals: true, strict: true });
  } catch (error) {
    throw new Misuse(messageOf(error));
  }
  const [file, ...more] = parsed.positionals;
  if (file === undefined) throw new Misuse("which file?");
  if (more.length) throw new Misuse(`one file at a time, but there is also ${more.join(", ")}`);
  return { file, values: parsed.values };
}

function oneOf<const T extends string>(name: string, value: string | undefined, allowed: readonly T[]): T | undefined {
  if (value === undefined || (allowed as readonly string[]).includes(value)) return value as T | undefined;
  throw new Misuse(`--${name} must be ${allowed.join(", ")}, not "${value}"`);
}

function toNumber(name: string, value: string): number {
  const number = value.trim() === "" ? NaN : Number(value);
  if (!Number.isFinite(number)) throw new Misuse(`--${name} needs a number, not "${value}"`);
  return number;
}

function toPair(name: string, text: string): [string, string] {
  const at = text.lastIndexOf("=");
  if (at < 1) throw new Misuse(`--${name} is written name=value, not "${text}"`);
  return [text.slice(0, at), text.slice(at + 1)];
}

function toBool([name, value]: [string, string]): [string, boolean] {
  if (value !== "true" && value !== "false") throw new Misuse(`--bool ${name} must be true or false, not "${value}"`);
  return [name, value === "true"];
}

// ── Reports ─────────────────────────────────────────────────────────────────────────────────────

const kilobytes = (n: number): string => (n < 1000 ? `${n} B` : `${(n / 1000).toFixed(1)} kB`);
const table = (rows: [string, string][]): string => rows.filter(([, text]) => text).map(([label, text]) => `  ${label.padEnd(11)} ${text}`).join("\n");

function describe(s: Summary): string {
  return table([
    ["artboard", `${s.artboard.width} × ${s.artboard.height}${s.artboard.background ? `, ${s.artboard.background}` : ""}`],
    ["nodes", `${s.nodes.total}${s.nodes.total ? ` (${Object.entries(s.nodes.byType).map(([type, n]) => `${n} ${type}`).join(", ")})` : ""}`],
    ["timelines", s.timelines.map((t) => `${t.id} ${t.durationMs} ms ${t.loop}`).join(", ") || "none"],
    ["components", s.components.map((c) => c.id).join(", ") || "none"],
    ["states", s.states.map((id) => (id === s.initialState ? `${id} (first)` : id)).join(", ") || "none"],
    ["inputs", s.inputs.map((i) => `${i.name} (${i.type})`).join(", ") || "none"],
    ["listeners", s.listeners ? String(s.listeners) : ""],
    ["size", `${kilobytes(s.bytes.raw)}, ${kilobytes(s.bytes.brotli)} with Brotli`],
  ]);
}

function describeInspection(it: Inspection): string {
  if (it.format === "rivlet") return `Rivlet${it.name ? `: ${it.name}` : ""}\n${describe(it)}`;
  const parts: string[] = [];
  if (it.source) {
    parts.push(`Rive ${it.source.version}${it.source.stopped ? ` (${it.source.stopped})` : ""}`);
    for (const board of it.source.artboards) {
      parts.push(table([
        ["artboard", `${board.name}, ${board.width} × ${board.height}, ${board.objects} objects`],
        ["timelines", board.timelines.map((t) => `${t.name} ${t.durationMs} ms ${t.loop}`).join(", ")],
        ...board.stateMachines.map((m): [string, string] => ["machine", `${m.name}: ${m.states} states, ${m.layers} layers${m.inputs.length ? `, inputs ${m.inputs.map((i) => `${i.name} (${i.type})`).join(", ")}` : ""}`]),
      ]));
    }
    const missing = Object.entries(it.source.unsupported);
    if (missing.length) parts.push(table([["left out", missing.map(([name, n]) => `${n} ${name}`).join(", ")]]));
  } else {
    parts.push(it.format === "lottie" ? "Lottie" : "dotLottie");
  }
  if (it.asRivlet) parts.push(`As Rivlet${it.asRivlet.name ? `: ${it.asRivlet.name}` : ""}\n${describe(it.asRivlet)}`);
  if (it.problem) parts.push(`Cannot be migrated: ${it.problem}`);
  if (it.warnings.length) parts.push(`Warnings\n${it.warnings.map((w) => `  ${warningText(w)}`).join("\n")}`);
  return parts.join("\n");
}

// ── Commands ────────────────────────────────────────────────────────────────────────────────────

const JSON_ENDINGS = [".json"] as const;

/** Writes a new document. Without a name to give it, it never replaces a file. Answers where it is. */
function save(json: string, source: string, output: string | undefined): string {
  if (output === "-" || (output === undefined && source === "-")) {
    process.stdout.write(json);
    return "stdout";
  }
  const path = output ?? join(dirname(source), `${basename(source).replace(/\.(riv|lottie|json|svg)$/i, "")}.rivlet.json`);
  if (output === undefined && existsSync(path)) throw new Problem(`${path} is already there. Give -o to replace it or to choose another name`);
  writeOutput(path, json, JSON_ENDINGS);
  return path;
}

const commands: Record<string, (args: string[]) => void> = {
  validate(args) {
    const { file } = read(args, {});
    const summary = summarize(readText(file));
    say(`${file} is valid\n${describe(summary)}`);
  },

  inspect(args) {
    const { file, values } = read(args, { json: { type: "boolean" } });
    const found = inspect(readInput(file));
    say(values.json ? asJson(found) : describeInspection(found));
  },

  migrate(args) {
    const { file, values } = read(args, {
      ...OUTPUT, interactive: { type: "string" }, animation: { type: "string" }, artboard: { type: "string" }, "state-machine": { type: "string" }, json: { type: "boolean" },
    });
    const interactive = oneOf("interactive", values.interactive, ["hover", "click", "scroll"]);
    const options: MigrateOptions = {
      ...(interactive && { interactive }),
      ...(values.animation !== undefined && { animation: values.animation }),
      ...(values.artboard !== undefined && { artboard: values.artboard }),
      ...(values["state-machine"] !== undefined && { stateMachine: values["state-machine"] }),
    };
    const { json, ...report } = migrateSource(readInput(file), options);
    if (values.json && values.output === "-") return say(asJson({ ...report, document: JSON.parse(json) }));
    const output = save(json, file, values.output);
    if (values.json) return (output === "stdout" ? remark : say)(asJson({ output, ...report }));
    const tell = output === "stdout" ? remark : say;
    const { nodes, timelines, components, states, inputs } = report.stats;
    tell(`${file} (${report.sourceFormat}) → ${output}\n  ${nodes} nodes, ${timelines} timelines, ${components} components, ${states} states, ${inputs} inputs, ${kilobytes(Buffer.byteLength(json))}`);
    if (report.warnings.length) remark(`${report.warnings.length === 1 ? "1 warning" : `${report.warnings.length} warnings`}\n${report.warnings.map((w) => `  ${warningText(w)}`).join("\n")}`);
  },

  "import-svg"(args) {
    const { file, values } = read(args, OUTPUT);
    const { json, warnings } = importSvg(readText(file));
    const output = save(json, file, values.output);
    const { nodes, artboard } = summarize(json);
    (output === "stdout" ? remark : say)(`${file} → ${output}\n  ${nodes.total} nodes on ${artboard.width} × ${artboard.height}`);
    for (const warning of warnings) remark(`  ${warning}`);
  },

  render(args) {
    const { file, values } = read(args, {
      ...OUTPUT, times: { type: "string" }, size: { type: "string" }, hover: { type: "boolean" }, bg: { type: "string" },
      fire: { type: "string", multiple: true }, bool: { type: "string", multiple: true }, number: { type: "string", multiple: true },
    });
    if (values.output === undefined) throw new Misuse("render needs -o <out.png>");
    const background: Background = oneOf("bg", values.bg, BACKGROUNDS) ?? "light";
    const inputs = Object.fromEntries([
      ...(values.bool ?? []).map((text) => toBool(toPair("bool", text))),
      ...(values.number ?? []).map((text): [string, number] => { const [name, value] = toPair("number", text); return [name, toNumber("number", value)]; }),
    ]);
    const times = (values.times ?? "0").split(",").map((t) => toNumber("times", t));
    const size = values.size === undefined ? DEFAULT_SIZE : toNumber("size", values.size);
    const began = performance.now();
    const strip = renderFilmstrip(readText(file), { times, size, hover: values.hover ?? false, fire: values.fire ?? [], inputs, background });
    const took = performance.now() - began;
    if (values.output === "-") process.stdout.write(strip.png);
    else writeOutput(values.output, strip.png, [".png"]);
    const tell = values.output === "-" ? remark : say;
    tell(`${values.output === "-" ? "stdout" : values.output}: ${strip.width} × ${strip.height}, ${kilobytes(strip.png.length)}, ${took.toFixed(0)} ms`);
    for (const f of strip.frames) tell(`  ${`${f.timeMs} ms`.padStart(8)}  ${f.state || "(no state machine)"}${f.blendingFrom ? `, blending from ${f.blendingFrom}` : ""}${f.moving ? "" : ", at rest"}`);
    for (const note of strip.notes) remark(`Note: ${note}`);
  },

  export(args) {
    const { file, values } = read(args, { ...OUTPUT, "time-ms": { type: "string" }, hover: { type: "boolean" } });
    const output = values.output ?? "";
    if (!/\.(html|svg)$/i.test(output)) throw new Misuse("export needs -o <out.html> or -o <out.svg>");
    const json = readText(file);
    if (/\.html$/i.test(output)) {
      if (values["time-ms"] !== undefined || values.hover) throw new Misuse("--time-ms and --hover are for .svg");
      writeOutput(output, toHtml(json), [".html"]);
    } else {
      const { svg, notes } = toSvg(json, { timeMs: toNumber("time-ms", values["time-ms"] ?? "0"), hover: values.hover ?? false });
      writeOutput(output, svg, [".svg"]);
      for (const note of notes) remark(`Note: ${note}`);
    }
    say(output);
  },

  mcp(args) {
    if (args.length) throw new Misuse(`mcp takes no arguments, but there is ${args.join(" ")}`);
    serve();
  },
};

function main([name, ...args]: string[]): void {
  if (name === "--version" || name === "-v") return say(version);
  if (name === undefined || name === "--help" || name === "-h" || name === "help" || args.includes("--help") || args.includes("-h")) {
    process.stdout.write(HELP);
    if (name === undefined) process.exitCode = 2;
    return;
  }
  try {
    const command = Object.hasOwn(commands, name) ? commands[name] : undefined;
    if (!command) throw new Misuse(`there is no command "${name}"`);
    command(args);
  } catch (error) {
    remark(`rivlet: ${messageOf(error)}`);
    if (error instanceof Misuse) remark("Run `rivlet --help` to see how it is used.");
    process.exitCode = error instanceof Misuse ? 2 : 1;
  }
}

// `rivlet … | head` closes the pipe early, which is nothing to report.
process.stdout.on("error", (error: NodeJS.ErrnoException) => process.exit(error.code === "EPIPE" ? 0 : 1));
main(process.argv.slice(2));
