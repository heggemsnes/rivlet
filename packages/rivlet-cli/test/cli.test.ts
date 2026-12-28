/** Runs the built command as its users do. Needs `scripts/build.sh` first. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { version } from "../package.json";
import { demo, DEMOS, DOT_LOTTIE, LOTTIE, readJson, readPng, RIVE, run, RUNTIMES, SVG, WITH_TEXT } from "./helpers.js";

let dir: string;
const at = (name: string): string => join(dir, name);
const put = (name: string, data: string | Uint8Array): string => {
  writeFileSync(at(name), data);
  return at(name);
};
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rivlet-cli-")); });
afterAll(() => rmSync(dir, { recursive: true }));

/** A black square that is only seen while `on`, and moves right as `level` says. */
const INPUTS = JSON.stringify({
  version: 1, artboard: { width: 40, height: 20 }, nodes: [{ id: "a", type: "rect", w: 20, h: 20, fill: "#000" }],
  timelines: [{ id: "right", durationMs: 1, tracks: [{ nodeId: "a", property: "x", keyframes: [{ t: 0, value: 20 }] }] }],
  stateMachine: {
    inputs: [{ name: "on", type: "bool" }, { name: "level", type: "number" }, { name: "go", type: "trigger" }], initialState: "left",
    states: [{ id: "left" }, { id: "by-bool", timelineId: "right" }, { id: "by-number", timelineId: "right" }, { id: "by-trigger", timelineId: "right" }],
    transitions: [
      { from: "left", to: "by-bool", conditions: [{ input: "on", op: "eq", value: true }] },
      { from: "left", to: "by-number", conditions: [{ input: "level", op: "gte", value: 3 }] },
      { from: "left", to: "by-trigger", conditions: [{ input: "go", op: "triggered" }] },
    ],
  },
});

describe.each([...RUNTIMES])("rivlet on %s", (runtime) => {
  const rivlet = (...args: string[]) => run(runtime, args);

  test("help, version and misuse", () => {
    expect(rivlet("--help")).toMatchObject({ status: 0, err: "" });
    expect(rivlet("render", "--help").out).toContain("--times");
    expect(rivlet("--version").out).toBe(`${version}\n`);
    expect(rivlet().status).toBe(2);
    for (const [args, message] of [
      [["dance"], /no command "dance"/], [["toString"], /no command/], [["validate"], /which file/], [["validate", "a", "b"], /one file at a time/], [["validate", "--what", "a"], /--what/],
      [["render", "a"], /needs -o/], [["render", "a", "-o", "a.png", "--bg", "pink"], /--bg must be/], [["render", "a", "-o", "a.png", "--times", "1,,2"], /needs a number/],
      [["render", "a", "-o", "a.png", "--bool", "on=maybe"], /true or false/], [["render", "a", "-o", "a.png", "--number", "3"], /name=value/],
      [["migrate", "a", "--interactive", "shout"], /--interactive must be/], [["export", "a", "-o", "a.gif"], /export needs/], [["mcp", "now"], /no arguments/],
    ] as const) {
      const { status, err, out } = rivlet(...args);
      expect([args, status, out]).toEqual([args, 2, ""]);
      expect(err).toMatch(message);
    }
  });

  test("validate", () => {
    const { status, out } = rivlet("validate", demo("bell"));
    expect(status).toBe(0);
    for (const part of ["320 × 320", "17 (4 group", "ring 1700 ms once", "idle (first), ring", "isHovered (bool), clickTrigger (trigger)", "with Brotli"]) expect(out).toContain(part);
    const bad = put("bad.rivlet.json", '{"version":1,"artboard":{"width":10,"height":10},"nodes":[{"id":"wing","type":"rect","w":1,"h":1,"opacity":"half"}]}');
    expect(rivlet("validate", bad)).toMatchObject({ status: 1, out: "", err: 'rivlet: node "wing": opacity must be a number\n' });
    expect(rivlet("validate", at("nothing.json"))).toMatchObject({ status: 1, err: `rivlet: cannot read ${at("nothing.json")}: there is no such file or folder\n` });
    // From a pipe, and with the mark that some Windows editors put first.
    expect(run(runtime, ["validate", "-"], `\uFEFF${INPUTS}`).status).toBe(0);
  });

  test("inspect", () => {
    expect(JSON.parse(rivlet("inspect", demo("spark"), "--json").out)).toMatchObject({ format: "rivlet", name: "Spark", initialState: "idle", listeners: 3 });
    expect(JSON.parse(rivlet("inspect", put("a.json", JSON.stringify(LOTTIE)), "--json").out)).toMatchObject({ format: "lottie", asRivlet: { artboard: { width: 100, height: 100 } }, warnings: [] });
    expect(JSON.parse(rivlet("inspect", put("a.lottie", DOT_LOTTIE), "--json").out).format).toBe("dotlottie");
    expect(JSON.parse(rivlet("inspect", put("a.riv", RIVE), "--json").out)).toMatchObject({ format: "rive", source: { artboards: [{ name: "Icon", width: 200 }] }, asRivlet: { artboard: { width: 200 } } });
    expect(rivlet("inspect", at("a.riv")).out).toMatch(/^Rive 7\.0\n +artboard +Icon, 200 × 100/);
    expect(rivlet("inspect", put("text.json", JSON.stringify(WITH_TEXT))).out).toContain("lottie-");
    expect(rivlet("inspect", put("junk.bin", "junk")).status).toBe(1);
    // A document with a comma too many gets the engine's message, and not one about Lottie.
    expect(rivlet("inspect", put("comma.rivlet.json", '{"version":1,}')).err).not.toContain("Lottie");
  });

  test("migrate", () => {
    for (const [name, data, format] of [["one.json", JSON.stringify(LOTTIE), "lottie"], ["two.lottie", DOT_LOTTIE, "dotlottie"], ["three.riv", RIVE, "rive"]] as const) {
      const source = put(name, data);
      const beside = at(`${name.split(".")[0]}.rivlet.json`);
      rmSync(beside, { force: true });
      const { status, out, err } = rivlet("migrate", source);
      expect([name, status, err]).toEqual([name, 0, ""]);
      expect(out).toContain(`(${format}) → ${beside}`);
      expect(rivlet("validate", beside).status).toBe(0);
      // It does not replace a file that it was not told to replace.
      expect(rivlet("migrate", source)).toMatchObject({ status: 1, out: "" });
      expect(rivlet("migrate", source, "-o", beside).status).toBe(0);
    }
    const hover = at("hover.rivlet.json");
    const report = JSON.parse(rivlet("migrate", at("one.json"), "-o", hover, "--interactive", "hover", "--json").out);
    expect(report).toMatchObject({ output: hover, sourceFormat: "lottie", warnings: [], stats: { inputs: 1 } });
    expect(readJson(hover).stateMachine.inputs[0].name).toBe("isHovered");

    const piped = rivlet("migrate", at("one.json"), "-o", "-");
    expect(JSON.parse(piped.out).version).toBe(1);
    expect(piped.err).toContain("→ stdout");
    expect(JSON.parse(rivlet("migrate", at("one.json"), "-o", "-", "--json").out)).toMatchObject({ sourceFormat: "lottie", document: { version: 1 } });
    const lossy = rivlet("migrate", put("lossy.json", JSON.stringify(WITH_TEXT)), "-o", at("lossy.rivlet.json"));
    expect(lossy.status).toBe(0);
    expect(lossy.err).toMatch(/^1 warning\n  lottie-text.*Title/);
    expect(rivlet("migrate", at("one.json"), "-o", at("notes.txt")).err).toContain("must be a .json file");
    expect(existsSync(at("notes.txt"))).toBe(false);
  });

  test("import-svg", () => {
    const { status, err } = rivlet("import-svg", put("icon.svg", SVG), "-o", at("icon.rivlet.json"));
    expect(status).toBe(0);
    expect(err).toContain("text");
    expect(readJson(at("icon.rivlet.json"))).toMatchObject({ artboard: { width: 40, height: 20 }, nodes: [{ id: "Box" }, { id: "Line" }] });
    expect(rivlet("import-svg", put("not.svg", "hello"), "-o", at("no.rivlet.json")).status).toBe(1);
  });

  test("render: a filmstrip, with frames where they should be", () => {
    const file = put("inputs.rivlet.json", INPUTS);
    const { status, out } = rivlet("render", file, "--times", "100,0,100", "--size", "80", "--bool", "on=true", "-o", at("strip.png"));
    expect(status).toBe(0);
    expect(out).toMatch(/strip\.png: 184 × 68, .* ms\n +0 ms +by-bool, at rest\n +100 ms +by-bool, at rest\n$/);
    const strip = readPng(readFileSync(at("strip.png")));
    expect(strip).toMatchObject({ width: 184, height: 68, channels: 3 });
    // The strip, the ground, and the square in the right half of both frames.
    expect(strip.at(2, 2)).toEqual([230, 233, 239]);
    for (const left of [8, 96]) {
      expect(strip.at(left, 8)).toEqual([255, 255, 255]);
      expect(strip.at(left + 39, 20)).toEqual([255, 255, 255]);
      expect(strip.at(left + 40, 20)).toEqual([0, 0, 0]);
      expect(strip.at(left + 79, 47)).toEqual([0, 0, 0]);
    }
    const ink = Array.from({ length: 80 }, (_, x) => strip.at(96 + x, 58)[0]!).filter((v) => v < 160);
    expect(ink.length).toBeGreaterThan(4);
  });

  test("render: inputs, triggers and backgrounds", () => {
    const file = put("inputs.rivlet.json", INPUTS);
    const state = (...args: string[]) => /0 ms +([\w-]+)/.exec(rivlet("render", file, "-o", at("one.png"), ...args).out)?.[1];
    expect([state(), state("--bool", "on=true"), state("--number", "level=3"), state("--number", "level=-3"), state("--fire", "go")]).toEqual(["left", "by-bool", "by-number", "left", "by-trigger"]);
    const picture = (...args: string[]) => {
      expect(rivlet("render", file, "--size", "40", "-o", at("one.png"), ...args).status).toBe(0);
      return readPng(readFileSync(at("one.png")));
    };
    expect(picture("--bg", "transparent")).toMatchObject({ width: 40, height: 20, channels: 4 });
    expect([picture("--bg", "transparent").at(30, 10), picture("--bg", "transparent").at(10, 10)]).toEqual([[0, 0, 0, 0], [0, 0, 0, 255]]);
    expect(picture("--bg", "dark").at(30, 10)).toEqual([27, 31, 41]);
    expect(picture("--bg", "checker").at(25, 1)).not.toEqual(picture("--bg", "checker").at(33, 1));
    const wrong = rivlet("render", file, "-o", at("no.png"), "--fire", "clickTrigger");
    expect(wrong).toMatchObject({ status: 1, err: 'rivlet: there is no trigger input "clickTrigger". The inputs are on, level, go\n' });
    expect(rivlet("render", file, "--hover", "-o", at("one.png")).err).toContain("Hovering changes nothing");
    expect(rivlet("render", file, "--size", "99999", "-o", at("no.png")).status).toBe(1);
    expect(existsSync(at("no.png"))).toBe(false);
    expect(readPng(rivlet("render", file, "-o", "-").stdout).width).toBe(256);
  });

  test("render: every demo", () => {
    for (const name of DEMOS) {
      const extra = name === "rocket" ? ["--bool", "Visible=true"] : ["--hover"];
      const { status, err } = rivlet("render", demo(name), "--times", "0,250,500,1200", ...extra, "-o", at(`${name}.png`));
      expect([name, status, err]).toEqual([name, 0, ""]);
      const strip = readPng(readFileSync(at(`${name}.png`)));
      expect(strip.width).toBe(name === "rocket" ? 972 : 1064);
      expect(strip.colors).toBeGreaterThan(40);
    }
    expect(rivlet("render", demo("rocket"), "-o", at("rocket.png")).err).toContain("Visible is false");
  });

  test("export", () => {
    expect(rivlet("export", demo("bell"), "-o", at("bell.html"))).toMatchObject({ status: 0, err: "" });
    const page = readFileSync(at("bell.html"), "utf8");
    expect(page).toMatch(/^<!doctype html>[^]*<canvas[^]*id="wasm">AGFzbQ/);
    expect(rivlet("export", demo("bell"), "-o", at("still.svg")).status).toBe(0);
    expect(rivlet("export", demo("bell"), "-o", at("ring.svg"), "--time-ms", "200", "--hover").status).toBe(0);
    const [still, ring] = ["still.svg", "ring.svg"].map((name) => readFileSync(at(name), "utf8"));
    expect(still).toMatch(/^<svg [^]*<title>Bell<\/title>[^]*<\/svg>\n$/);
    expect(ring).not.toBe(still!);
    expect(rivlet("export", demo("bell"), "-o", at("x.html"), "--hover").status).toBe(2);
  });
});
