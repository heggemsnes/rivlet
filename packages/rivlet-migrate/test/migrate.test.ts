import { describe, expect, test } from "bun:test";
import { inspectRive, migrate, type MigrateOptions, type MigrationResult } from "../src/index.js";
import type { Document, Node, Track } from "../src/types.js";
import { color, fill, float, layer, lottie, moving, path, rect, type Riv, riv, shapes, still, stroke, text, uint, zip } from "./fixtures.js";
import { bounds, type Frame, Player } from "./player.js";

type Loaded = { result: MigrationResult; document: Document; player: Player; codes: string[] };

/** Migrates, loads the result in the engine, and plays it for a while there. Every frame is checked. */
function load(input: Uint8Array | string | object, options?: MigrateOptions): Loaded {
  const result = migrate(input, options);
  const document = result.document as Document;
  new Player(document).play(2500);
  return { result, document, player: new Player(document), codes: [...new Set(result.warnings.map((w) => w.code))] };
}

const all = (nodes: readonly Node[]): Node[] => nodes.flatMap((n) => [n, ...all(n.children ?? [])]);
const find = ({ document }: Loaded, type: string): Node => all([...document.nodes, ...(document.components ?? []).flatMap((c) => c.nodes)]).find((n) => n.type === type)!;
const track = ({ document }: Loaded, property: string): Track => document.timelines.flatMap((t) => t.tracks).find((t) => t.property === property)!;
const box = (frame: Frame): number[] => {
  const { left, top, right, bottom } = bounds(frame);
  return [left, top, right, bottom].map((v) => Math.round(v * 10) / 10);
};

describe("Lottie shapes", () => {
  test("a rectangle, a circle and an ellipse stay what they are", () => {
    const loaded = load(lottie([
      shapes([rect(10, 20, 30, 40, 5), fill(1, 0, 0)]),
      shapes([{ ty: "el", p: still([50, 50]), s: still([20, 20]) }, fill(0, 1, 0)]),
      shapes([{ ty: "el", p: still([50, 50]), s: still([20, 40]) }, fill(0, 0, 1)]),
    ]));
    expect(find(loaded, "rect")).toMatchObject({ x: 10, y: 20, w: 30, h: 40, rx: 5, fill: "#ff0000" });
    expect(find(loaded, "circle")).toMatchObject({ cx: 50, cy: 50, r: 10, fill: "#00ff00" });
    expect(find(loaded, "ellipse")).toMatchObject({ rx: 10, ry: 20, fill: "#0000ff" });
    // The first layer of a Lottie file is on top, so it is drawn last.
    expect(loaded.player.frame().fills).toEqual(["#0000ffff", "#00ff00ff", "#ff0000ff"]);
    expect(loaded.document.artboard).toEqual({ width: 100, height: 100 });
    expect(loaded.document.timelines[0]).toMatchObject({ durationMs: 1000, loop: "loop" });
    expect(loaded.result).toMatchObject({ sourceFormat: "lottie", warnings: [], stats: { nodes: 3, timelines: 1, components: 0, states: 0, inputs: 0 } });
  });

  test("an outline with curves becomes path data", () => {
    const curved = { v: [[0, 0], [40, 0], [40, 40]], i: [[0, 0], [0, 0], [0, 0]], o: [[10, -10], [0, 0], [0, 0]], c: true };
    const loaded = load(lottie([shapes([{ ty: "sh", ks: still(curved) }, fill(0, 0, 0, { r: 2 })])]));
    expect(find(loaded, "path")).toMatchObject({ d: "M0 0C10-10 40 0 40 0L40 40Z", fillRule: "evenodd" });
  });

  test("outlines morph, with the ease of their keyframes", () => {
    const [small, large] = [path([[0, 0], [10, 0], [10, 10], [0, 10]]), path([[0, 0], [50, 0], [50, 50], [0, 50]])];
    const loaded = load(lottie([shapes([{ ty: "sh", ks: moving([[0, small], [60, large]], [0.5, 0, 0.5, 1]) }, fill(0, 0, 0)])]));
    expect(track(loaded, "d").keyframes).toEqual([
      { t: 0, value: "M0 0L10 0L10 10L0 10Z", ease: { cubicBezier: [0.5, 0, 0.5, 1] } },
      { t: 1000, value: "M0 0L50 0L50 50L0 50Z" },
    ]);
    expect(box(loaded.player.play(500))).toEqual([0, 0, 30, 30]);
  });

  test("stars and polygons, and shapes whose size is animated", () => {
    const star = { ty: "sr", sy: 1, p: still([50, 50]), r: still(0), pt: still(5), or: still(40), ir: still(20), os: still(0), is: still(0) };
    expect(find(load(lottie([shapes([star, fill(1, 1, 0)])])), "path")).toMatchObject({ fill: "#ffff00" });
    expect(box(load(lottie([shapes([{ ...star, sy: 2, pt: still(4) }, fill(1, 1, 0)])])).player.frame())).toEqual([10, 10, 90, 90]);
    const growing = load(lottie([shapes([{ ...rect(0, 0, 0, 0), p: still([50, 50]), s: moving([[0, [0, 0]], [60, [80, 40]]]) }, fill(0, 0, 0)])]));
    expect(box(growing.player.play(500))).toEqual([30, 40, 70, 60]);
  });

  test("strokes keep width, ends and corners, and share a node with the fill below", () => {
    const loaded = load(lottie([shapes([rect(0, 0, 10, 10), stroke(moving([[0, 2], [30, 6]]), { lc: 2, lj: 3, o: still(50) }), fill(1, 0, 0)])]));
    expect(loaded.document.nodes).toHaveLength(1);
    expect(find(loaded, "rect")).toMatchObject({ fill: "#ff0000", stroke: { color: "#00000080", width: 2, cap: "round", join: "bevel" } });
    expect(track(loaded, "strokeWidth").keyframes).toEqual([{ t: 0, value: 2 }, { t: 500, value: 6 }]);
  });

  test("a trim cuts the paths above it, also in groups", () => {
    const line = { ty: "sh", ks: still(path([[0, 50], [100, 50]], false)) };
    const loaded = load(lottie([shapes([
      { ty: "gr", nm: "Line", it: [line, stroke(4), { ty: "tr" }] },
      { ty: "tm", s: still(0), e: moving([[0, 0], [60, 100]]), o: still(90), m: 1 },
    ])]));
    expect(loaded.codes).toEqual([]);
    expect(find(loaded, "path")).toMatchObject({ name: "Line", stroke: { trimEnd: 0, trimOffset: 0.25 } });
    expect(track(loaded, "trimEnd").keyframes).toEqual([{ t: 0, value: 0 }, { t: 1000, value: 1 }]);
    expect(box(loaded.player.play(500))).toEqual([25, 50, 75, 50]);
  });

  test("two trims after each other are combined", () => {
    const line = { ty: "sh", ks: still(path([[0, 50], [100, 50]], false)) };
    const loaded = load(lottie([shapes([line, { ty: "tm", s: still(50), e: still(100), o: still(0), m: 1 }, { ty: "tm", s: still(0), e: still(50), o: still(0), m: 1 }, stroke(4)])]));
    expect(box(loaded.player.frame())).toEqual([50, 50, 75, 50]);
  });

  test("linear and radial gradients, with opacities of their own", () => {
    const gradient = (t: number, k: number[], p: number): object => ({ ty: "gf", t, o: still(100), s: still([0, 0]), e: still([50, 0]), g: { p, k: still(k) }, h: still(50), a: still(0) });
    const loaded = load(lottie([
      shapes([rect(0, 0, 50, 50), gradient(1, [0, 1, 0, 0, 1, 0, 0, 1], 2) as Record<string, unknown>]),
      shapes([{ ty: "el", p: still([0, 0]), s: still([50, 50]) }, gradient(2, [0, 1, 1, 1, 1, 0, 0, 0, 0, 1, 0.5, 0.5, 1, 0], 2) as Record<string, unknown>]),
    ]));
    expect(find(loaded, "rect").fill).toEqual({ type: "linearGradient", x1: 0, y1: 0, x2: 50, y2: 0, stops: [{ offset: 0, color: "#ff0000" }, { offset: 1, color: "#0000ff" }] });
    expect(find(loaded, "circle").fill).toEqual({
      type: "radialGradient", cx: 0, cy: 0, r: 50, fx: 25, fy: 0,
      stops: [{ offset: 0, color: "#ffffff" }, { offset: 0.5, color: "#80808080" }, { offset: 1, color: "#00000000" }],
    });
    expect(loaded.player.frame().ops).toContain(17);
  });

  test("colours move together with their opacity", () => {
    const loaded = load(lottie([shapes([rect(0, 0, 10, 10), { ...fill(0, 0, 0), c: moving([[0, [1, 0, 0, 1]], [60, [0, 0, 1, 1]]]), o: still(50) }])]));
    expect(track(loaded, "fillColor").keyframes).toEqual([{ t: 0, value: "#ff000080" }, { t: 1000, value: "#0000ff80" }]);
  });
});

describe("Lottie movement", () => {
  test("anchor, position, scale and rotation, with cubic eases", () => {
    const loaded = load(lottie([shapes([rect(0, 0, 20, 20), fill(0, 0, 0)], {
      ks: { a: still([10, 10]), p: still([50, 50]), s: still([200, 100]), r: moving([[0, 0], [60, 90]], [0.42, 0, 0.58, 1]) },
    })]));
    expect(find(loaded, "rect").transform).toEqual({ x: 40, y: 40, scaleX: 2, pivotX: 10, pivotY: 10 });
    expect(track(loaded, "rotation").keyframes[0]).toEqual({ t: 0, value: 0, ease: { cubicBezier: [0.42, 0, 0.58, 1] } });
    expect(box(loaded.player.frame())).toEqual([30, 40, 70, 60]);
    expect(box(loaded.player.play(999.99))).toEqual([40, 30, 60, 70]);
  });

  test("x and y apart, holds, and opacity", () => {
    const hold = { a: 1, k: [{ t: 0, s: [0], h: 1 }, { t: 30, s: [40] }] };
    const loaded = load(lottie([shapes([rect(0, 0, 10, 10), fill(0, 0, 0)], { ks: { p: { s: true, x: hold, y: still(5) }, o: moving([[0, 100], [60, 0]]) } })]));
    expect(track(loaded, "x").keyframes).toEqual([{ t: 0, value: 0, ease: "hold" }, { t: 500, value: 40 }]);
    expect(box(loaded.player.play(480))).toEqual([0, 5, 10, 15]);
    const later = loaded.player.play(120);
    expect(box(later)).toEqual([40, 5, 50, 15]);
    expect(later.alphas[0]!).toBeCloseTo(0.4, 2);
  });

  test("a path of motion that bends is followed at an even speed", () => {
    // A quarter of a circle, close enough.
    const k = [{ t: 0, s: [0, 0], to: [55.23, 0], ti: [0, -55.23], o: { x: 0, y: 0 }, i: { x: 1, y: 1 } }, { t: 60, s: [100, 100] }];
    const loaded = load(lottie([shapes([rect(0, 0, 1, 1), fill(0, 0, 0)], { ks: { p: { a: 1, k } } })]));
    const [left, top] = box(loaded.player.play(500));
    expect(left!).toBeCloseTo(70.7, 0);
    expect(top!).toBeCloseTo(29.3, 0);
  });

  test("the older format, where a keyframe says where it ends", () => {
    const k = [{ t: 0, s: [0], e: [90], o: { x: [0], y: [0] }, i: { x: [1], y: [1] } }, { t: 60 }];
    const loaded = load(lottie([shapes([rect(0, 0, 10, 10), fill(0, 0, 0)], { ks: { r: { a: 1, k } } })]));
    expect(track(loaded, "rotation").keyframes).toEqual([{ t: 0, value: 0 }, { t: 1000, value: 90 }]);
  });

  test("layers move with their parents but do not fade with them", () => {
    const loaded = load(lottie([
      layer(3, { nm: "Arm", ind: 1, parent: 3, ks: { p: moving([[0, [10, 0]], [60, [30, 0]]]), o: still(0) } }),
      shapes([rect(0, 0, 10, 10), fill(0, 0, 0)], { nm: "Hand", ind: 2, parent: 1, ks: { p: still([5, 5]) } }),
      layer(3, { nm: "Body", ind: 3, ks: { s: still([200, 200]) } }),
    ]));
    const [body] = loaded.document.nodes;
    expect(body).toMatchObject({ type: "group", name: "Body", transform: { scaleX: 2, scaleY: 2 } });
    expect(body!.children![0]).toMatchObject({ type: "group", name: "Arm", children: [{ type: "rect", name: "Hand" }] });
    expect(box(loaded.player.frame())).toEqual([30, 10, 50, 30]);
    expect(box(loaded.player.play(500))).toEqual([50, 10, 70, 30]);
  });

  test("a skew, and an anchor that moves", () => {
    const skewed = load(lottie([shapes([rect(0, 0, 10, 10), fill(0, 0, 0)], { ks: { sk: still(-45), sa: still(0) } })]));
    expect(box(skewed.player.frame())).toEqual([0, 0, 20, 10]);
    // Along the other axis the same skew leans the other way.
    const across = load(lottie([shapes([rect(0, 0, 10, 10), fill(0, 0, 0)], { ks: { sk: still(-45), sa: still(90) } })]));
    expect(box(across.player.frame())).toEqual([0, -10, 10, 10]);
    const anchored = load(lottie([shapes([rect(0, 0, 10, 10), fill(0, 0, 0)], { ks: { a: moving([[0, [0, 0]], [60, [10, 0]]]), p: still([50, 50]), r: still(90) } })]));
    expect(box(anchored.player.play(500))).toEqual([40, 45, 50, 55]);
  });

  test("layers are only seen in their own time", () => {
    const loaded = load(lottie([shapes([rect(0, 0, 10, 10), fill(1, 0, 0)], { ip: 15, op: 45 }), shapes([rect(0, 0, 10, 10), fill(0, 0, 1)], { ip: 90, op: 120 })]));
    expect(loaded.player.play(200).fills).toEqual([]);
    expect(loaded.player.play(200).fills).toEqual(["#ff0000ff"]);
    expect(loaded.player.play(400).fills).toEqual([]);
  });

  test("time starts at the first frame of the animation", () => {
    const loaded = load(lottie([shapes([rect(0, 0, 10, 10), fill(0, 0, 0)], { ip: 30, op: 90, ks: { p: moving([[30, [0, 0]], [90, [60, 0]]]) } })], { ip: 30, op: 90 }));
    expect(box(loaded.player.play(500))).toEqual([30, 0, 40, 10]);
  });
});

describe("Lottie compositions", () => {
  const dot = { id: "dot", nm: "Dot", layers: [shapes([rect(0, 0, 10, 10), fill(0, 0, 0)], { ks: { p: moving([[0, [0, 0]], [60, [60, 0]]]) } })] };
  const inside = (more: object): Record<string, unknown> => layer(0, { refId: "dot", w: 100, h: 100, ...more });

  test("become components that are used again", () => {
    const loaded = load(lottie([inside({ ks: { p: still([0, 20]) } }), inside({ ks: { p: still([0, 60]) } })], { assets: [dot] }));
    expect(loaded.result.stats).toMatchObject({ components: 1 });
    expect(loaded.document.components![0]).toMatchObject({ id: "dot", width: 100, height: 100 });
    expect(all(loaded.document.nodes).filter((n) => n.type === "instance")).toHaveLength(2);
    // The clips of the two are 100 wide, so look at the dots themselves.
    const xs = loaded.player.play(500).points.map((p) => Math.round(p[0]));
    expect(xs.filter((x) => x === 30 || x === 40)).toHaveLength(8);
  });

  test("start at a time of their own, and at a speed of their own", () => {
    const loaded = load(lottie([inside({ st: 30, ip: 30, sr: 0.5 })], { assets: [dot] }));
    expect(find(loaded, "instance")).toMatchObject({ componentId: "dot", timeOffsetMs: -1000, speed: 2 });
    expect(loaded.player.play(400).fills).toEqual([]);
    // Frame 45: a quarter of a second in, at twice the speed.
    expect(box(loaded.player.play(350))).toEqual([30, 0, 40, 10]);
    // And the same one round later.
    expect(box(loaded.player.play(1000))).toEqual([30, 0, 40, 10]);
  });

  test("can be inside each other, but not inside themselves", () => {
    const pair = { id: "pair", layers: [inside({ st: -30 })] };
    const loaded = load(lottie([layer(0, { refId: "pair", w: 100, h: 100 })], { assets: [pair, dot] }));
    expect(loaded.document.components!.map((c) => c.id)).toEqual(["dot", "pair"]);
    expect(box(loaded.player.play(250))).toEqual([45, 0, 55, 10]);
    const endless = load(lottie([layer(0, { refId: "loop" })], { assets: [{ id: "loop", layers: [shapes([rect(0, 0, 5, 5), fill(0, 0, 0)]), layer(0, { refId: "loop" })] }] }));
    expect(endless.codes).toEqual(["lottie-recursion"]);
  });

  test("whose time is remapped are written out in place", () => {
    const loaded = load(lottie([inside({ tm: moving([[0, 1], [60, 0]]) })], { assets: [{ id: "dot", layers: [layer(0, { refId: "inner", w: 100, h: 100 })] }, { ...dot, id: "inner" }] }));
    expect(loaded.document.components).toBeUndefined();
    expect(box(loaded.player.play(250))).toEqual([45, 0, 55, 10]);
  });
});

describe("Lottie masks and mattes", () => {
  const full = (more: object): Record<string, unknown> => shapes([rect(0, 0, 100, 100), fill(0, 0, 0)], more as Record<string, unknown>);
  const mask = (mode: string, x: number, more: object = {}): object => ({ mode, inv: false, pt: still(path([[x, 0], [x + 50, 0], [x + 50, 50], [x, 50]])), o: still(100), ...more });

  test("masks add up, and take away", () => {
    const added = load(lottie([full({ masksProperties: [mask("a", 0), mask("a", 25)] })]));
    expect(find(added, "rect").clipPath).toBe("M0 0L50 0L50 50L0 50ZM25 0L75 0L75 50L25 50Z");
    const cut = load(lottie([full({ masksProperties: [mask("a", 0), mask("s", 25)] })]));
    expect(cut.document.nodes[0]).toMatchObject({ clipPath: "M0 0L50 0L50 50L0 50Z", children: [{ clipPath: { type: "path", fillRule: "evenodd" } }] });
    expect(cut.codes).toEqual([]);
    expect(cut.player.frame().ops.filter((op) => op === 19)).toHaveLength(2);
  });

  test("a mask that only moves or grows takes its content back", () => {
    const wipe = { mode: "a", pt: moving([[0, path([[0, 0], [0, 0], [0, 100], [0, 100]])], [60, path([[0, 0], [100, 0], [100, 100], [0, 100]])]]), o: still(100) };
    const loaded = load(lottie([full({ masksProperties: [wipe] })]));
    expect(loaded.codes).toEqual([]);
    const { points } = loaded.player.play(500);
    // First the clip, which has come half of the way, then the rectangle, which has not moved.
    expect(points.slice(0, 4).map((p) => Math.round(p[0]))).toEqual([0, 50, 50, 0]);
    expect(Math.max(...points.slice(4).map((p) => p[0]))).toBeCloseTo(100, 0);
  });

  test("a mask that changes its form is reported", () => {
    const morph = { mode: "a", pt: moving([[0, path([[0, 0], [10, 0], [10, 10]])], [60, path([[0, 0], [90, 0], [20, 80]])]]), o: still(100) };
    const loaded = load(lottie([full({ nm: "Sky", masksProperties: [morph] })]));
    expect(loaded.result.warnings).toHaveLength(1);
    expect(loaded.result.warnings[0]).toMatchObject({ code: "lottie-animated-mask", path: 'layer "Sky"' });
    expect(find(loaded, "rect").clipPath).toBe("M0 0L90 0L20 80Z");
  });

  test("a layer shows through its matte, wherever that goes", () => {
    const matte = (more: object): Record<string, unknown> => shapes([{ ty: "el", p: still([0, 0]), s: still([20, 20]) }, fill(1, 1, 1)], { td: 1, ...more });
    const standing = load(lottie([matte({ ks: { p: still([50, 50]) } }), full({ tt: 1 })]));
    expect(standing.document.nodes).toHaveLength(1);
    expect(find(standing, "rect").clipPath).toMatch(/^M50 40C/);
    const walking = load(lottie([matte({ ks: { p: moving([[0, [0, 50]], [60, [100, 50]]]), s: still([200, 100]) } }), full({ tt: 1 })]));
    const { points } = walking.player.play(500);
    expect(box({ ...walking.player.frame(), points: points.slice(0, 13) })).toEqual([30, 40, 70, 60]);
    expect(box({ ...walking.player.frame(), points: points.slice(13) })).toEqual([0, 0, 100, 100]);
    const inverted = load(lottie([matte({}), full({ tt: 2 })]));
    expect(find(inverted, "rect").clipPath).toMatchObject({ fillRule: "evenodd" });
  });
});

describe("Lottie, what is left out", () => {
  test("is reported, and the rest is drawn", () => {
    const loaded = load(lottie([
      layer(5, { nm: "Title", t: {} }),
      layer(2, { nm: "Photo", refId: "image_0" }),
      layer(1, { nm: "Card", sw: 40, sh: 20, sc: "#ABCDEF", ddd: 1, bm: 1, ef: [{ nm: "Drop Shadow", ty: 25 }], ks: { r: { a: 0, k: 0, x: "var $bm_rt = time * 10;" } } }),
      shapes([rect(0, 0, 10, 10), { ty: "rp", c: still(3) }, stroke(2, { d: [{ n: "d", v: still(4) }] })], { nm: "Dots" }),
    ]));
    expect(loaded.codes.sort()).toEqual(["lottie-3d", "lottie-blend-mode", "lottie-dash", "lottie-effect", "lottie-expression", "lottie-image", "lottie-repeater", "lottie-text"]);
    expect(loaded.result.warnings.find((w) => w.code === "lottie-expression")!.path).toBe('layer "Card" > ks.r');
    expect(all(loaded.document.nodes).map((n) => n.type)).toEqual(["rect", "rect"]);
    expect(find(loaded, "rect")).toMatchObject({ name: "Dots" });
    expect(loaded.player.frame().fills).toEqual(["#abcdefff"]);
  });

  test("values of the wrong kind are as if they were not there", () => {
    const odd = { nm: 7, parent: "1", masksProperties: {}, ef: "none", ks: { p: true, a: null, s: { a: 1, k: [] }, r: { a: 0, k: "x" }, o: { a: 1, k: [{ t: 0 }] } } };
    const loaded = load(lottie([shapes([{ ty: "gr", it: "nothing" }, { ...rect(0, 0, 10, 10), nm: {} }, fill(0, 0, 0)], odd)], { assets: {}, nm: [] }));
    expect(box(loaded.player.frame())).toEqual([0, 0, 10, 10]);
    expect(loaded.codes).toEqual([]);
  });

  test("is an error only when nothing can be read", () => {
    expect(() => migrate("{}")).toThrow(/not a Lottie animation/);
    expect(() => migrate("<svg>")).toThrow(/not JSON/);
    expect(() => migrate(lottie([], { fr: 0 }))).toThrow(/above 0/);
    expect(load(lottie([null, layer(4), layer(0, { refId: "gone" }), shapes([{ ty: "sh" }, { ty: "gr" }, fill(0, 0, 0)])] as Record<string, unknown>[])).codes).toEqual(["lottie-missing-asset"]);
  });
});

describe("interactive", () => {
  const slide = lottie([shapes([rect(0, 0, 10, 10), fill(0, 0, 0)], { ks: { p: moving([[0, [0, 0]], [60, [60, 0]]]) } })]);

  test("hover plays while isHovered is true", () => {
    const { result, player } = load(slide, { interactive: "hover", name: "Slide" });
    expect(result.document.name).toBe("Slide");
    expect(result.stats).toMatchObject({ states: 2, inputs: 1 });
    expect(box(player.play(400))).toEqual([0, 0, 10, 10]);
    player.bool("isHovered", true);
    player.play(500);
    expect(player.state).toBe("playing");
    expect(bounds(player.frame()).left).toBeGreaterThan(25);
    player.bool("isHovered", false);
    expect(box(player.play(400))).toEqual([0, 0, 10, 10]);
    expect(player.state).toBe("idle");
  });

  test("click plays it once, again and again", () => {
    const { player } = load(slide, { interactive: "click" });
    player.fire("clickTrigger");
    expect(box(player.play(1500))).toEqual([60, 0, 70, 10]);
    player.fire("clickTrigger");
    expect(bounds(player.play(300)).left).toBeLessThan(25);
  });

  test("scroll plays it once when it comes into view", () => {
    const { player } = load(slide, { interactive: "scroll" });
    expect(box(player.play(300))).toEqual([0, 0, 10, 10]);
    player.bool("Visible", true);
    expect(box(player.play(3000))).toEqual([60, 0, 70, 10]);
  });
});

describe("dotLottie", () => {
  const slide = (y: number, more: object = {}): object => lottie([shapes([rect(0, y, 10, 10), fill(0, 0, 0)], { nm: "Box", ks: { p: moving([[0, [0, 0]], [60, [60, 0]]]) } })], more as Record<string, unknown>);

  test("version 1, with its settings", () => {
    const manifest = { version: "1.0", animations: [{ id: "one", speed: 2, loop: false }, { id: "two" }] };
    const archive = zip({ "manifest.json": manifest, "animations/one.json": slide(0), "animations/two.json": slide(50) });
    const loaded = load(archive);
    expect(loaded.result.sourceFormat).toBe("dotlottie");
    expect(loaded.document.timelines[0]).toMatchObject({ durationMs: 500, loop: "once" });
    expect(loaded.codes).toEqual(["dotlottie-animations"]);
    expect(box(loaded.player.play(250))).toEqual([30, 0, 40, 10]);
    expect(box(load(archive, { animation: "two" }).player.frame())).toEqual([0, 50, 10, 60]);
    expect(() => migrate(archive, { animation: "three" })).toThrow(/It has: one, two/);
  });

  test("stored files, a note at the end, and no manifest to speak of", () => {
    const loaded = load(zip({ "a/only.json": slide(0) }, { stored: true, note: "made by hand" }));
    expect(loaded.codes).toEqual(["dotlottie-manifest"]);
    expect(box(loaded.player.play(500))).toEqual([30, 0, 40, 10]);
  });

  const machine = {
    initial: "rest",
    states: [
      { type: "PlaybackState", name: "rest", animation: "one", autoplay: false, transitions: [{ type: "Tweened", duration: 0.1, toState: "go", guards: [{ type: "Boolean", inputName: "isHovered", conditionType: "Equal", compareTo: true }] }] },
      { type: "PlaybackState", name: "go", animation: "one", autoplay: true, segment: "late", transitions: [{ type: "Transition", toState: "other", guards: [{ type: "Event", inputName: "done" }] }] },
      { type: "PlaybackState", name: "other", animation: "two", autoplay: true, loop: true, mode: "Reverse", speed: 2, transitions: [] },
      { type: "GlobalState", name: "any", transitions: [{ type: "Transition", toState: "rest", guards: [{ type: "Numeric", inputName: "level", conditionType: "GreaterThan", compareTo: 3 }] }] },
    ],
    interactions: [
      { type: "PointerEnter", layerName: "Box", actions: [{ type: "SetBoolean", inputName: "isHovered", value: true }] },
      { type: "OnComplete", stateName: "go", actions: [{ type: "Fire", inputName: "done" }] },
      { type: "PointerDown", actions: [{ type: "OpenUrl" }] },
    ],
    inputs: [{ type: "Boolean", name: "isHovered", value: false }, { type: "Numeric", name: "level", value: 1 }, { type: "Event", name: "done" }],
  };

  test("version 2, with a state machine over two animations", () => {
    const manifest = { version: "2", initial: { stateMachine: "sm" }, animations: [{ id: "one" }, { id: "two" }], stateMachines: [{ id: "sm" }] };
    const loaded = load(zip({ "manifest.json": manifest, "a/one.json": slide(0, { markers: [{ cm: "late", tm: 30, dr: 30 }] }), "a/two.json": slide(50), "s/sm.json": machine }));
    const { document, player } = loaded;
    expect(loaded.codes).toEqual(["dotlottie-interaction"]);
    expect(loaded.result.stats).toMatchObject({ states: 3, inputs: 2, timelines: 3 });
    expect(document.stateMachine!.transitions).toEqual([
      { from: "rest", to: "go", conditions: [{ input: "isHovered", op: "eq", value: true }], blendMs: 100 },
      { from: "go", to: "other", exitTime: 1 },
      { from: "*", to: "rest", conditions: [{ input: "level", op: "gt", value: 3 }] },
    ]);
    expect(box(player.play(300))).toEqual([0, 0, 10, 10]);
    player.pointer("enter", 5, 5);
    // The second half of the animation, from its marker.
    expect(box(player.play(300))[1]).toBe(0);
    expect(bounds(player.frame()).left).toBeGreaterThan(40);
    player.play(400);
    expect(player.state).toBe("other");
    // Now the other animation, backwards.
    const [before, after] = [bounds(player.frame()), bounds(player.play(50))];
    expect(before.top).toBe(50);
    expect(after.left).toBeLessThan(before.left);
    player.number("level", 5);
    player.play(50);
    expect(player.state).toBe("rest");
  });

  test("a machine that waits in its global state", () => {
    const waiting = { initial: "wait", inputs: [{ type: "Event", name: "tap" }], states: [{ type: "GlobalState", name: "wait", transitions: [{ toState: "play", guards: [{ type: "Event", inputName: "tap" }] }] }, { type: "PlaybackState", name: "play", animation: "", autoplay: true, transitions: [] }] };
    const { player } = load(zip({ "manifest.json": { animations: [{ id: "one" }], stateMachines: [{ id: "sm" }] }, "a/one.json": slide(0), "s/sm.json": waiting }));
    expect(box(player.play(500))).toEqual([0, 0, 10, 10]);
    player.fire("tap");
    expect(box(player.play(1500))).toEqual([60, 0, 70, 10]);
  });

  test("damaged archives say so", () => {
    const whole = zip({ "manifest.json": { animations: [{ id: "one" }] }, "a/one.json": slide(0) });
    expect(() => migrate(whole.slice(0, whole.length - 30))).toThrow(/has no end/);
    expect(() => migrate(zip({ "manifest.json": {} }))).toThrow(/no animation/);
    expect(() => migrate(zip({ "manifest.json": "{" }))).toThrow(/"manifest.json" .* not JSON/);
  });
});

// Rive. Numbers are core types and property keys; ids are places among the components of the artboard.

const named = (name: string): Record<number, ReturnType<typeof text>> => ({ 4: text(name) });
const in_ = (parent: number): Record<number, ReturnType<typeof uint>> => ({ 5: uint(parent) });
const artboard = (more: Riv[1] = {}): Riv => [1, { ...named("Icon"), 7: float(200), 8: float(100), ...more }];
const frames = (...keys: [frame: number, value: number, more?: Riv[1]][]): Riv[] => keys.map(([frame, value, more]) => [30, { 67: uint(frame), 68: uint(1), 70: float(value), ...more }]);
const keyed = (object: number, property: number, list: Riv[]): Riv[] => [[25, { 51: uint(object) }], [26, { 53: uint(property) }], ...list];

/** A red box and a stroked triangle, two animations and a state machine that hovers and clicks. */
const icon: Riv[] = [
  [23],
  artboard(),
  /* 1 */ [3, { ...named("Box"), ...in_(0), 13: float(50), 14: float(50) }],
  /* 2 */ [7, { ...in_(1), 20: float(40), 21: float(20) }],
  /* 3 */ [20, in_(1)],
  /* 4 */ [18, { ...in_(3), 37: color(0xffff0000) }],
  /* 5 */ [3, { ...named("Line"), ...in_(0), 13: float(100) }],
  /* 6 */ [16, { ...in_(5), 32: uint(0) }],
  /* 7 */ [5, { ...in_(6), 24: float(0), 25: float(10) }],
  /* 8 */ [5, { ...in_(6), 24: float(80), 25: float(10) }],
  /* 9 */ [24, { ...in_(5), 47: float(4), 48: uint(1) }],
  /* 10 */ [18, { ...in_(9), 37: color(0x800000ff) }],
  /* 11 */ [47, { ...in_(9), 114: float(0), 115: float(0.5), 117: uint(1) }],
  /* 12 */ [28, { 63: float(0.42), 64: float(0), 65: float(0.58), 66: float(1) }],
  [31, { 55: text("idle"), 56: uint(60), 57: uint(60) }],
  [31, { 55: text("spin"), 56: uint(60), 57: uint(60), 59: uint(1) }],
  ...keyed(1, 13, frames([0, 50, { 68: uint(2), 69: uint(12) }], [60, 150])),
  ...keyed(11, 115, frames([0, 0.5], [60, 1])),
  [31, { 55: text("pop"), 56: uint(60), 57: uint(30) }],
  ...keyed(1, 14, frames([0, 50], [30, 80])),
  [53, { 55: text("Machine") }],
  [59, { 138: text("isHovered") }],
  [58, { 138: text("clickTrigger") }],
  [57, { 138: text("Layer 1") }],
  [63], [65, { 151: uint(3) }],
  [62],
  [64],
  [61, { 149: uint(0) }], [65, { 151: uint(4), 158: uint(100) }], [71, { 155: uint(0) }], [65, { 151: uint(5) }], [68, { 155: uint(1) }],
  [61, { 149: uint(1) }], [65, { 151: uint(3) }], [71, { 155: uint(0), 156: uint(1) }],
  [61, { 149: uint(2) }], [65, { 151: uint(3), 152: uint(4 | 8), 160: uint(100) }],
];

describe("Rive", () => {
  test("shapes, strokes, trims and eases", () => {
    const loaded = load(riv(icon));
    expect(loaded.result).toMatchObject({ sourceFormat: "rive", stats: { nodes: 2, timelines: 3, states: 3, inputs: 2 } });
    // Going back to "idle", Rive would leave the box where it was. That is said, and nothing else.
    expect(loaded.codes).toEqual(["rive-kept-values"]);
    expect(loaded.document).toMatchObject({ name: "Icon", artboard: { width: 200, height: 100 } });
    expect(find(loaded, "rect")).toMatchObject({ name: "Box", x: -20, y: -10, w: 40, h: 20, fill: "#ff0000", transform: { x: 50, y: 50 } });
    expect(find(loaded, "path")).toMatchObject({ name: "Line", d: "M0 10L80 10", stroke: { color: "#0000ff80", width: 4, cap: "round", trimEnd: 0.5 } });
    // What is first in the file is on top.
    expect(loaded.document.nodes.map((n) => n.name)).toEqual(["Line", "Box"]);
    expect(track(loaded, "x").keyframes).toEqual([{ t: 0, value: 50, ease: { cubicBezier: [0.42, 0, 0.58, 1] } }, { t: 1000, value: 150 }]);
    expect(loaded.document.timelines.map((t) => [t.name ?? t.id, t.durationMs, t.loop])).toEqual([["idle", 1000, "once"], ["spin", 1000, "loop"], ["pop", 500, "once"]]);
  });

  test("the state machine answers isHovered and clickTrigger", () => {
    const { player } = load(riv(icon));
    expect(player.state).toBe("idle");
    player.bool("isHovered", true);
    player.play(500);
    expect(player.state).toBe("spin");
    player.bool("isHovered", false);
    player.play(50);
    expect(player.state).toBe("idle");
    player.fire("clickTrigger");
    player.play(100);
    expect(player.state).toBe("pop");
    player.play(500);
    expect(player.state).toBe("idle");
  });

  test("groups, gradients, clips and round corners", () => {
    const loaded = load(riv([
      artboard(),
      /* 1 */ [2, { ...named("Group"), ...in_(0), 13: float(100), 14: float(50), 15: float(Math.PI / 2), 18: float(0.5) }],
      /* 2 */ [3, { ...named("Card"), ...in_(1) }],
      /* 3 */ [7, { ...in_(2), 20: float(40), 21: float(20), 31: float(6) }],
      /* 4 */ [20, in_(2)],
      /* 5 */ [17, { ...in_(4), 42: float(0), 33: float(0), 34: float(20), 35: float(0) }],
      /* 6 */ [19, { ...in_(5), 38: color(0xffffffff), 39: float(0) }],
      /* 7 */ [19, { ...in_(5), 38: color(0xff000000), 39: float(1) }],
      /* 8 */ [3, { ...named("Window"), ...in_(1) }],
      /* 9 */ [4, { ...in_(8), 20: float(10), 21: float(10) }],
      /* 10 */ [42, { ...in_(1), 92: uint(8) }],
    ]));
    expect(loaded.codes).toEqual([]);
    expect(find(loaded, "rect")).toMatchObject({ rx: 6, opacity: 0.5, transform: { rotation: 90 }, fill: { type: "radialGradient", r: 20 } });
    expect(find(loaded, "rect").clipPath).toMatch(/^M0-5C/);
  });

  test("a nested artboard is a component with its own time", () => {
    const loaded = load(riv([
      artboard({ 4: text("Page") }),
      /* 1 */ [92, { ...in_(0), 197: uint(1), 13: float(20), 14: float(30) }],
      /* 2 */ [96, { ...in_(1), 198: uint(1), 199: float(2), 201: uint(1) }],
      artboard({ 4: text("Wheel") }),
      ...icon.slice(2),
    ]));
    expect(loaded.document.components).toHaveLength(1);
    expect(find(loaded, "instance")).toMatchObject({ componentId: "wheel", timelineId: "spin", speed: 2, transform: { x: 20, y: 30 } });
    expect(loaded.player.frame().fills).toEqual(["#ff0000ff"]);
  });

  test("what it does not know is left out, and the rest keeps its place", () => {
    const newer = [...icon];
    // A type and a property from the future, first in the artboard: every id after it goes up by one.
    newer.splice(2, 0, [9999, { 9998: float(1), 9997: text("later"), 9996: uint(7), 9995: color(1), 9994: float(2) }]);
    const bytes = riv(newer, { table: { 9998: 2, 9997: 1, 9996: 0, 9995: 3, 9994: 2 } });
    const { unsupported, stopped } = inspectRive(bytes);
    expect(unsupported).toEqual({ "type 9999": 1 });
    expect(stopped).toBeUndefined();
    const shifted = riv([[23], artboard(), [9999, { 9998: float(1) }], [3, { ...named("Box"), ...in_(0) }], [4, { ...in_(2), 20: float(10), 21: float(10) }], [20, in_(2)], [18, { ...in_(4), 37: color(0xff00ff00) }]], { table: { 9998: 2 } });
    const loaded = load(shifted);
    expect(loaded.codes).toEqual(["rive-unknown-type"]);
    expect(loaded.player.frame().fills).toEqual(["#00ff00ff"]);
  });

  test("text, images and the like are reported", () => {
    const loaded = load(riv([...icon.slice(0, 13), [134, { ...named("Title"), ...in_(0) }], [100, { ...named("Photo"), ...in_(0) }]]));
    expect(loaded.codes.sort()).toEqual(["rive-image", "rive-text"]);
    expect(loaded.result.warnings.map((w) => w.path).sort()).toEqual(["Photo", "Title"]);
  });

  test("a file that is cut short gives what there is", () => {
    const bytes = riv(icon);
    const loaded = load(bytes.slice(0, bytes.length - 60));
    expect(loaded.codes).toContain("rive-incomplete");
    expect(loaded.player.frame().fills).toEqual(["#ff0000ff"]);
    expect(() => migrate(riv(icon, { major: 6 }))).toThrow(/version 6/);
    expect(() => migrate(riv([]))).toThrow(/no artboard/);
    expect(() => migrate(riv(icon), { artboard: "Other" })).toThrow(/It has: Icon/);
  });

  test("inspectRive tells what is in it", () => {
    expect(inspectRive(riv(icon)).artboards).toEqual([{
      name: "Icon", width: 200, height: 100, objects: 13,
      timelines: [
        { name: "idle", durationMs: 1000, fps: 60, loop: "once" },
        { name: "spin", durationMs: 1000, fps: 60, loop: "loop" },
        { name: "pop", durationMs: 500, fps: 60, loop: "once" },
      ],
      stateMachines: [{ name: "Machine", layers: 1, states: 6, transitions: 5, listeners: 0, inputs: [{ name: "isHovered", type: "bool" }, { name: "clickTrigger", type: "trigger" }] }],
    }]);
  });
});

describe("migrate", () => {
  test("finds out what it is given", () => {
    const source = lottie([shapes([rect(0, 0, 10, 10), fill(0, 0, 0)])]);
    const json = JSON.stringify(source);
    const inputs = [source, json, new TextEncoder().encode(`\uFEFF${json}`), zip({ "manifest.json": { animations: [{ id: "a" }] }, "a/a.json": source }), riv(icon)];
    expect(inputs.map((input) => load(input).result.sourceFormat)).toEqual(["lottie", "lottie", "lottie", "dotlottie", "rive"]);
    expect(load(riv(icon).buffer).result.sourceFormat).toBe("rive");
  });
});
