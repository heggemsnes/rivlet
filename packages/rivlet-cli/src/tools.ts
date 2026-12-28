/** The tools of the MCP server. */
import format from "../../../docs/format.md" with { type: "text" };
import skill from "../../../skills/rivlet/SKILL.md" with { type: "text" };
import { BACKGROUNDS, DEFAULT_SIZE, renderFilmstrip } from "./filmstrip.js";
import { importSvg, migrateSource, readInput, readText, summarize, toHtml, toSvg, warningText, writeOutput } from "./operations.js";
import { Problem } from "./problem.js";

type Content = { type: "text"; text: string } | { type: "image"; mimeType: "image/png"; data: string };
type Schema = { type: "object"; properties: Record<string, object>; required?: string[]; additionalProperties: false };
export type Tool = {
  name: string;
  title: string;
  description: string;
  inputSchema: Schema;
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint: false };
  run(args: Record<string, unknown>): Content[];
};

export const FORMAT = format;

/** The part of the skill about writing files. The rest is about the command line and about pages. */
export const GUIDE = /<!-- guide -->\s*([^]*?)\s*<!-- \/guide -->/.exec(skill)?.[1] ?? "";

export const INSTRUCTIONS = `Rivlet animations are JSON files (.rivlet.json) with a drawing, timelines and a state machine.
Call rivlet_schema before you write or edit one. After each change, call rivlet_render_preview at a few times and look at the picture: a file can be valid and still look wrong.
Paths are best given as absolute. Give outputPath for large documents, so that they need not pass through the conversation.`;

// ── Arguments ───────────────────────────────────────────────────────────────────────────────────

/** Reads arguments one by one, and says what is wrong in words that a model can act on. */
class Args {
  constructor(private readonly given: Record<string, unknown>, known: Schema) {
    const names = Object.keys(known.properties);
    for (const name of Object.keys(given)) if (!names.includes(name)) throw new Problem(`there is no argument "${name}". The arguments are ${names.join(", ")}`);
  }
  private get<T>(name: string, fits: (value: unknown) => value is T, what: string): T | undefined {
    const value = this.given[name] ?? undefined;
    if (value === undefined || fits(value)) return value;
    throw new Problem(`"${name}" must be ${what}`);
  }
  text(name: string): string | undefined {
    return this.get(name, (v) => typeof v === "string", "text");
  }
  flag(name: string): boolean {
    return this.get(name, (v) => typeof v === "boolean", "true or false") ?? false;
  }
  number(name: string): number | undefined {
    return this.get(name, (v): v is number => typeof v === "number" && Number.isFinite(v), "a number");
  }
  numbers(name: string): number[] | undefined {
    return this.get(name, (v): v is number[] => Array.isArray(v) && v.every((n) => typeof n === "number"), "a list of numbers");
  }
  inputs(name: string): Record<string, boolean | number> | undefined {
    return this.get(name, (v): v is Record<string, boolean | number> => isObject(v) && Object.values(v).every((i) => typeof i === "boolean" || typeof i === "number"), "an object of booleans and numbers");
  }
  choice<const T extends string>(name: string, allowed: readonly T[]): T | undefined {
    return this.get(name, (v): v is T => (allowed as readonly unknown[]).includes(v), `one of ${allowed.join(", ")}`);
  }
  /** A JSON document, as an object or as text. */
  document(name: string): string | undefined {
    const value = this.get(name, (v): v is string | object => typeof v === "string" || isObject(v), "a JSON object");
    return typeof value === "object" ? JSON.stringify(value) : value;
  }
  /** What `name` holds, or what `read` finds in the file at `path`. Exactly one must be given. */
  source<T>(name: string, inline: string | undefined, read: (path: string) => T): T | string {
    const path = this.text("path");
    if ((inline === undefined) === (path === undefined)) throw new Problem(`give either "${name}" or "path"`);
    return inline ?? read(path!);
  }
}
const isObject = (value: unknown): value is object => typeof value === "object" && value !== null && !Array.isArray(value);

// ── Descriptions ────────────────────────────────────────────────────────────────────────────────

const JSON_ARG = { type: "object", description: "The .rivlet.json document itself." };
const PATH_ARG = { type: "string", description: "Path of a .rivlet.json file, instead of json." };
const outputArg = (what: string): object => ({ type: "string", description: what });
const schema = (properties: Record<string, object>, required?: string[]): Schema => ({ type: "object", properties, ...(required && { required }), additionalProperties: false });

const text = (value: string): Content => ({ type: "text", text: value });
const asJson = (value: unknown): string => JSON.stringify(value, null, 2);

/** Gives a new document: in a file when there is a path for it, and else as text after the report. */
function deliver(json: string, report: object, outputPath: string | undefined): Content[] {
  if (outputPath === undefined) return [text(asJson(report)), text(json)];
  writeOutput(outputPath, json, [".json"]);
  return [text(asJson({ output: outputPath, ...report }))];
}

const READS = { readOnlyHint: true, openWorldHint: false } as const;
const WRITES = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false } as const;

/** A tool, with its arguments checked against its own schema. */
const tool = (it: Omit<Tool, "run"> & { run(args: Args): Content[] }): Tool => ({ ...it, run: (given) => it.run(new Args(given, it.inputSchema)) });

export const tools: Tool[] = [
  tool({
    name: "rivlet_schema",
    title: "How to write Rivlet animations",
    description: "Returns a short guide to the .rivlet.json format, with working examples of the common cases: hover, morphing, drawing a line, click, components and scroll reveal. Read it before you write or edit an animation.",
    inputSchema: schema({}),
    annotations: READS,
    run: () => [text(`${GUIDE}\n\nThe resource rivlet://format is the whole reference.`)],
  }),

  tool({
    name: "rivlet_validate",
    title: "Check a Rivlet animation",
    description: "Checks a .rivlet.json document with the engine that plays it. Returns what is in it (artboard, nodes, timelines, states, inputs, size), or the exact mistake and where it is.",
    inputSchema: schema({ json: JSON_ARG, path: PATH_ARG }),
    annotations: READS,
    run: (args) => [text(asJson({ valid: true, ...summarize(args.source("json", args.document("json"), readText)) }))],
  }),

  tool({
    name: "rivlet_import_svg",
    title: "Turn an SVG into a Rivlet document",
    description: "Turns an SVG, such as one from Figma, into a .rivlet.json document without timelines. Ids in the SVG become node ids, so animate those next. Returns a summary and the document, or writes it to outputPath.",
    inputSchema: schema({
      svg: { type: "string", description: "The SVG source." },
      path: { type: "string", description: "Path of an .svg file, instead of svg." },
      outputPath: outputArg("Where to write the .rivlet.json. Replaces a file that is there."),
    }),
    annotations: WRITES,
    run(args) {
      const { json, warnings } = importSvg(args.source("svg", args.text("svg"), readText));
      const { artboard, nodes } = summarize(json);
      return deliver(json, { artboard, nodes, warnings }, args.text("outputPath"));
    },
  }),

  tool({
    name: "rivlet_migrate",
    title: "Turn Lottie or Rive into Rivlet",
    description: "Turns a Lottie (.json, .lottie) or Rive (.riv) file into a .rivlet.json document. Warnings tell what has no counterpart and was left out. Returns stats, warnings and the document, or writes it to outputPath, which is best for all but small files.",
    inputSchema: schema({
      path: { type: "string", description: "Path of a .riv, .lottie or Lottie .json file." },
      lottieJson: { type: "object", description: "A Lottie animation itself, instead of path." },
      interactive: { type: "string", enum: ["hover", "click", "scroll"], description: "Lottie only: play on hover, on each click, or when scrolled into view. Without it, the animation just plays." },
      outputPath: outputArg("Where to write the .rivlet.json. Replaces a file that is there."),
    }),
    annotations: WRITES,
    run(args) {
      const interactive = args.choice("interactive", ["hover", "click", "scroll"]);
      const { json, sourceFormat, stats, warnings } = migrateSource(args.source("lottieJson", args.document("lottieJson"), readInput), interactive && { interactive });
      return deliver(json, { sourceFormat, stats, warnings: warnings.map(warningText) }, args.text("outputPath"));
    },
  }),

  tool({
    name: "rivlet_render_preview",
    title: "See a Rivlet animation",
    description: "Draws an animation at some moments, as a filmstrip that you can look at: frames from left to right with the time in ms under each. Also tells which state it is in at each time. All inputs are set at 0 ms, so choose times that fall inside the movement.",
    inputSchema: schema({
      json: JSON_ARG,
      path: PATH_ARG,
      times: { type: "array", items: { type: "number" }, description: "Milliseconds after the start. Default [0, 250, 500, 750]. One time gives a single picture." },
      size: { type: "integer", description: `Longest side of each frame in pixels. Default ${DEFAULT_SIZE}. Use 512 with few times to look at details.` },
      hover: { type: "boolean", description: "The pointer is over it. Sets isHovered when the file has that input." },
      fire: { type: "string", description: "Name of a trigger to fire at the start, such as clickTrigger." },
      inputs: { type: "object", additionalProperties: { type: ["boolean", "number"] }, description: 'Inputs to set at the start, such as {"Visible": true, "level": 3}.' },
      bg: { type: "string", enum: BACKGROUNDS, description: "What is behind the drawing. Default light. Use dark for light drawings." },
      outputPath: outputArg("Also write the .png here. Replaces a file that is there."),
    }),
    annotations: WRITES,
    run(args) {
      const fire = args.text("fire");
      const outputPath = args.text("outputPath");
      const json = args.source("json", args.document("json"), readText);
      const began = performance.now();
      const { png, ...about } = renderFilmstrip(json, {
        times: args.numbers("times") ?? [0, 250, 500, 750],
        size: args.number("size") ?? DEFAULT_SIZE,
        hover: args.flag("hover"),
        fire: fire === undefined ? [] : [fire],
        inputs: args.inputs("inputs") ?? {},
        background: args.choice("bg", BACKGROUNDS) ?? "light",
      });
      const renderMs = Math.round(performance.now() - began);
      if (outputPath !== undefined) writeOutput(outputPath, png, [".png"]);
      return [
        text(asJson({ ...(outputPath !== undefined && { output: outputPath }), ...about, renderMs })),
        { type: "image", mimeType: "image/png", data: png.toString("base64") },
      ];
    },
  }),

  tool({
    name: "rivlet_export",
    title: "Export a Rivlet animation",
    description: "Makes a file that needs nothing else: an .html page that plays the animation, or an .svg of one frame. The end of outputPath decides which. Without outputPath it returns the SVG.",
    inputSchema: schema({
      json: JSON_ARG,
      path: PATH_ARG,
      outputPath: outputArg("Where to write the .html or .svg. Replaces a file that is there."),
      timeMs: { type: "number", description: "SVG: which moment, in milliseconds after the start. Default 0." },
      hover: { type: "boolean", description: "SVG: with the pointer over it." },
    }),
    annotations: WRITES,
    run(args) {
      const json = args.source("json", args.document("json"), readText);
      const outputPath = args.text("outputPath");
      if (outputPath && /\.html$/i.test(outputPath)) {
        writeOutput(outputPath, toHtml(json), [".html"]);
        return [text(asJson({ output: outputPath }))];
      }
      const { svg, notes } = toSvg(json, { timeMs: args.number("timeMs") ?? 0, hover: args.flag("hover") });
      if (outputPath === undefined) return [text(svg), ...notes.map(text)];
      writeOutput(outputPath, svg, [".html", ".svg"]);
      return [text(asJson({ output: outputPath, notes }))];
    },
  }),
];
