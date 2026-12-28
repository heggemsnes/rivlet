/** Talks to `rivlet mcp` as a client does: a process of its own, over stdin and stdout. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GUIDE } from "../src/tools.js";
import { CLI, demo, LOTTIE, readJson, readPng, RIVE, run, RUNTIMES, SVG, WITH_TEXT } from "./helpers.js";

type Content = { type: string; text: string; mimeType: string; data: string };
type Result = { content: Content[]; isError?: boolean };

class Client {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly waiting = new Map<number, (message: any) => void>();
  private readonly closed: Promise<number | null>;
  private id = 0;
  private buffer = "";
  /** Everything that is not an answer to a request, which should be nothing. */
  readonly stray: string[] = [];
  constructor(runtime: string) {
    this.child = spawn(runtime, [CLI, "mcp"], { cwd: tmpdir() });
    this.child.stdout.setEncoding("utf8").on("data", (text: string) => {
      this.buffer += text;
      const lines = this.buffer.split("\n");
      this.buffer = lines.pop()!;
      for (const line of lines) {
        const message = JSON.parse(line);
        const done = this.waiting.get(message.id);
        if (done) done(message);
        else this.stray.push(line);
      }
    });
    this.child.stderr.setEncoding("utf8").on("data", (text: string) => this.stray.push(text));
    this.closed = new Promise((done) => this.child.on("close", done));
  }
  send(message: object): void {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  }
  request(method: string, params?: object): Promise<any> {
    const id = ++this.id;
    return new Promise((done) => {
      this.waiting.set(id, done);
      this.send({ id, method, params });
    });
  }
  async call(name: string, args?: object): Promise<Result> {
    return (await this.request("tools/call", { name, arguments: args })).result;
  }
  /** Closes stdin, as clients do to end a server. Answers its exit code. */
  close(): Promise<number | null> {
    this.child.stdin.end();
    return this.closed;
  }
}

let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rivlet-mcp-")); });
afterAll(() => rmSync(dir, { recursive: true }));

const json = (result: Result): any => JSON.parse(result.content[0]!.text);

describe.each([...RUNTIMES])("rivlet mcp on %s", (runtime) => {
  test("a whole session", async () => {
    const at = (name: string): string => join(dir, `${runtime}-${name}`);
    const client = new Client(runtime);

    const { result: hello } = await client.request("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(hello).toMatchObject({ protocolVersion: "2025-03-26", capabilities: { tools: {}, resources: {} }, serverInfo: { name: "rivlet" } });
    client.send({ method: "notifications/initialized" });
    expect((await client.request("ping")).result).toEqual({});

    const { result: { tools } } = await client.request("tools/list");
    expect(tools.map((t: { name: string }) => t.name)).toEqual(["rivlet_schema", "rivlet_validate", "rivlet_import_svg", "rivlet_migrate", "rivlet_render_preview", "rivlet_export"]);
    for (const tool of tools) {
      expect(tool.description.length).toBeGreaterThan(40);
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.run).toBeUndefined();
    }

    // Read how it is done, and use the first example.
    const guide = (await client.call("rivlet_schema")).content[0]!.text;
    const example = JSON.parse(/```json\n([^]*?)```/.exec(guide)![1]!);
    const valid = await client.call("rivlet_validate", { json: example });
    expect(valid.isError).toBeUndefined();
    expect(json(valid)).toMatchObject({ valid: true, name: "Arrow", states: ["idle", "hover"] });
    expect(json(await client.call("rivlet_validate", { json: JSON.stringify(example) })).valid).toBe(true);
    expect(json(await client.call("rivlet_validate", { path: demo("bell") })).nodes.total).toBe(17);
    example.nodes[0].r = "wide";
    expect(await client.call("rivlet_validate", { json: example })).toEqual({ content: [{ type: "text", text: 'node "disc": r must be a number' } as Content], isError: true });

    const imported = await client.call("rivlet_import_svg", { svg: SVG });
    expect(json(imported)).toMatchObject({ artboard: { width: 40 }, nodes: { total: 2 } });
    expect(JSON.parse(imported.content[1]!.text).nodes[0].id).toBe("Box");
    expect(json(await client.call("rivlet_import_svg", { svg: SVG, outputPath: at("icon.rivlet.json") })).output).toBe(at("icon.rivlet.json"));
    expect(readJson(at("icon.rivlet.json")).nodes).toHaveLength(2);

    writeFileSync(at("a.riv"), RIVE);
    const rive = await client.call("rivlet_migrate", { path: at("a.riv") });
    expect(json(rive).sourceFormat).toBe("rive");
    expect(JSON.parse(rive.content[1]!.text).artboard).toEqual({ width: 200, height: 100 });
    const migrated = await client.call("rivlet_migrate", { lottieJson: LOTTIE, interactive: "hover", outputPath: at("box.rivlet.json") });
    expect(migrated.content).toHaveLength(1);
    expect(json(migrated)).toMatchObject({ sourceFormat: "lottie", warnings: [], stats: { inputs: 1 } });
    expect(json(await client.call("rivlet_migrate", { lottieJson: WITH_TEXT })).warnings[0]).toContain("Title");

    // Look at it: the red box starts at the left and has gone when the pointer has been there for a while.
    const seen = await client.call("rivlet_render_preview", { path: at("box.rivlet.json"), times: [0, 900], size: 100, hover: true, outputPath: at("box.png") });
    expect(json(seen)).toMatchObject({ output: at("box.png"), width: 224, height: 128, frameWidth: 100, frames: [{ timeMs: 0 }, { timeMs: 900 }], notes: [] });
    const image = seen.content[1]!;
    expect([image.type, image.mimeType]).toEqual(["image", "image/png"]);
    const png = Buffer.from(image.data, "base64");
    expect(png.toString("base64")).toBe(image.data);
    expect(png.equals(readFileSync(at("box.png")))).toBe(true);
    const strip = readPng(png);
    expect([strip.at(8 + 10, 8 + 10), strip.at(116 + 10, 8 + 10), strip.at(116 + 75, 8 + 10)]).toEqual([[255, 0, 0], [255, 255, 255], [255, 0, 0]]);
    const spark = await client.call("rivlet_render_preview", { path: demo("spark"), fire: "clickTrigger", inputs: { turbo: true }, bg: "dark" });
    expect(json(spark).frames.map((f: { timeMs: number }) => f.timeMs)).toEqual([0, 250, 500, 750]);
    expect(readPng(Buffer.from(spark.content[1]!.data, "base64")).colors).toBeGreaterThan(100);

    expect((await client.call("rivlet_export", { path: demo("bell"), timeMs: 200, hover: true })).content[0]!.text).toMatch(/^<svg [^]*<\/svg>\n$/);
    for (const end of ["html", "svg"]) {
      expect(json(await client.call("rivlet_export", { path: demo("bell"), outputPath: at(`bell.${end}`) })).output).toBe(at(`bell.${end}`));
      expect(existsSync(at(`bell.${end}`))).toBe(true);
    }

    const { result: { resources } } = await client.request("resources/list");
    expect(resources).toMatchObject([{ uri: "rivlet://format", mimeType: "text/markdown" }]);
    const { result: { contents } } = await client.request("resources/read", { uri: "rivlet://format" });
    expect(contents[0].text).toBe(readFileSync(new URL("../../../docs/format.md", import.meta.url), "utf8"));

    expect(await client.close()).toBe(0);
    expect(client.stray).toEqual([]);
  });

  test("mistakes are explained, and do not stop the server", async () => {
    const client = new Client(runtime);
    const { result } = await client.request("initialize", { protocolVersion: "1999-01-01" });
    expect(result.protocolVersion).toBe("2025-11-25");
    const code = async (method: string, params?: object): Promise<number> => (await client.request(method, params)).error.code;
    expect([await code("prompts/list"), await code("toString"), await code("tools/call", { name: "dance" }), await code("tools/call", { name: "rivlet_schema", arguments: [] }), await code("resources/read", { uri: "rivlet://other" })])
      .toEqual([-32601, -32601, -32602, -32602, -32002]);
    for (const [name, args, message] of [
      ["rivlet_validate", {}, /either "json" or "path"/],
      ["rivlet_validate", { path: "a", json: {} }, /either "json" or "path"/],
      ["rivlet_validate", { file: "a" }, /no argument "file". The arguments are json, path/],
      ["rivlet_validate", { path: join(dir, "nothing.json") }, /no such file/],
      ["rivlet_migrate", { lottieJson: { hello: 1 } }, /./],
      ["rivlet_migrate", { lottieJson: LOTTIE, interactive: "shout" }, /one of hover, click, scroll/],
      ["rivlet_render_preview", { path: demo("bell"), times: "0" }, /"times" must be a list of numbers/],
      ["rivlet_render_preview", { path: demo("bell"), times: [] }, /from 1 to 60 times/],
      ["rivlet_render_preview", { path: demo("bell"), inputs: { isOn: true } }, /no bool input "isOn". The inputs are isHovered, clickTrigger/],
      ["rivlet_render_preview", { path: demo("bell"), outputPath: join(dir, "bell.txt") }, /must be a \.png file/],
      ["rivlet_export", { path: demo("bell"), outputPath: join(dir, "bell.png") }, /\.html or \.svg/],
    ] as const) {
      const { isError, content } = await client.call(name, args);
      expect(isError).toBe(true);
      expect(content[0]!.text).toMatch(message);
    }
    expect((await client.request("ping")).result).toEqual({});
    expect(await client.close()).toBe(0);
    expect(client.stray).toEqual([]);
  });

  test("lists, framed messages, and what is not a message", () => {
    const ping = (id: number): object => ({ jsonrpc: "2.0", id, method: "ping" });
    const lines = run(runtime, ["mcp"], `\nnot json\n${JSON.stringify([ping(1), { jsonrpc: "2.0", method: "notifications/x" }, ping(2)])}\r\n[]\n{"jsonrpc":"2.0","id":9,"result":{}}\n${JSON.stringify(ping(3))}`);
    expect(lines.status).toBe(0);
    expect(lines.out.trim().split("\n").map((l) => JSON.parse(l))).toMatchObject([
      { id: null, error: { code: -32700 } }, [{ id: 1, result: {} }, { id: 2, result: {} }], { id: null, error: { code: -32600 } }, { id: 3, result: {} },
    ]);
    // The length is in bytes, and the ø takes two.
    const body = JSON.stringify({ jsonrpc: "2.0", id: "ø", method: "ping" });
    const framed = `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
    const answer = JSON.stringify({ jsonrpc: "2.0", id: "ø", result: {} });
    expect(run(runtime, ["mcp"], framed + framed).out).toBe(`Content-Length: ${Buffer.byteLength(answer)}\r\n\r\n${answer}`.repeat(2));
  });

  test("a message that comes in pieces", async () => {
    const child = spawn(runtime, [CLI, "mcp"]);
    let out = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    for (const byte of Buffer.from('{"jsonrpc":"2.0","id":"å","method":"ping"}\n')) child.stdin.write(Buffer.of(byte));
    child.stdin.end();
    await new Promise((done) => child.on("close", done));
    expect(JSON.parse(out)).toEqual({ jsonrpc: "2.0", id: "å", result: {} });
  });
});

test("every example in the skill is a valid file that moves", () => {
  const skill = readFileSync(new URL("../../../skills/rivlet/SKILL.md", import.meta.url), "utf8");
  const examples = [...skill.matchAll(/```json\n([^]*?)```/g)].map(([, text]) => text!);
  expect(examples).toHaveLength(6);
  for (const text of examples) {
    expect(GUIDE).toContain(text);
    const { inputs = [] } = JSON.parse(text).stateMachine ?? {};
    const set = inputs.flatMap((i: { name: string; type: string }) => (i.type === "trigger" ? ["--fire", i.name] : ["--bool", `${i.name}=true`]));
    const { status, stdout, err } = run("node", ["render", "-", "--times", "0,200", "--size", "100", ...set, "-o", "-"], text);
    expect(status).toBe(0);
    expect(err).toMatch(/^stdout:/);
    const strip = readPng(stdout);
    const frames = [8, 116].map((left) => Array.from({ length: 50 }, (_, y) => Array.from({ length: 50 }, (_, x) => strip.at(left + x * 2, 8 + y * 2)).join()).join());
    expect(frames[0] === frames[1]).toBe(false);
  }
});
