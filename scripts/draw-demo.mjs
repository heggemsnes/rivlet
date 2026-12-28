// Draws the demo animations into demo/animations/. They are ordinary `.rivlet.json` files; this
// script only does the arithmetic (arcs, a crescent, the dashes along a flight).
// Usage: bun scripts/draw-demo.mjs
import { writeFileSync } from "node:fs";

// One family: warm signals on petrol, with cool papers and a near-black between them.
const INK = "#14211f";
const PETROL = "#0b3b3c";
const TEAL = "#14857c";
const MINT = "#9fdfd0";
const PAPER = "#f6f7f2";
const STONE = "#c6cec8";
const SLATE = "#93a09a";
const SIGNAL = "#ff5126";
const RUST = "#d63a14";
const GOLD = "#ffc23a";

const OUT = { cubicBezier: [0.22, 1, 0.36, 1] };
const IN = { cubicBezier: [0.55, 0, 0.9, 0.45] };
const IN_OUT = { cubicBezier: [0.65, 0, 0.35, 1] };
const SINE = { cubicBezier: [0.37, 0, 0.63, 1] };
const spring = (stiffness, damping) => ({ spring: { stiffness, damping } });

const round = (n, digits = 2) => Number(n.toFixed(digits)) + 0;
const DEG = 180 / Math.PI;
/** The point at `angle` degrees, clockwise from the right, `r` away from (cx, cy). */
const polar = (cx, cy, r, angle) => [cx + r * Math.cos(angle / DEG), cy + r * Math.sin(angle / DEG)];
const xy = (points) => points.map(([x, y]) => `${round(x)} ${round(y)}`).join(" ");
const polygon = (points) => `M${points.map((p) => xy([p])).join("L")}Z`;
const range = (count, make) => Array.from({ length: count }, (_, i) => make(i));

/** An arc from one angle to another in `count` curves, which follow a point that is already there. */
const arc = (cx, cy, r, from, to, count) => {
  const step = (to - from) / count;
  const k = (4 / 3) * Math.tan(step / DEG / 4) * r;
  return range(count, (i) => {
    const [a, b] = [from + i * step, from + (i + 1) * step];
    const [p, q] = [polar(cx, cy, r, a), polar(cx, cy, r, b)];
    const lead = ([x, y], angle, way) => [x - Math.sin(angle / DEG) * k * way, y + Math.cos(angle / DEG) * k * way];
    return `C${xy([lead(p, a, 1), lead(q, b, -1), q])}`;
  }).join("");
};
/** A star with four points, around (0, 0). */
const star4 = (long, waist) => polygon(range(8, (i) => polar(0, 0, i % 2 ? waist : long, i * 45 - 90)));

const path = (id, d, fill, more = {}) => ({ id, type: "path", d, fill, ...more });
const circle = (id, cx, cy, r, fill, more = {}) => ({ id, type: "circle", cx, cy, r, fill, ...more });
const rect = (id, x, y, w, h, rx, fill, more = {}) => ({ id, type: "rect", x, y, w, h, ...(rx && { rx }), fill, ...more });
const group = (id, children, transform, more = {}) => ({ id, type: "group", ...(transform && { transform }), ...more, children });
const line = (id, d, color, width, more = {}, node = {}) => ({ id, type: "path", d, ...node, stroke: { color, width, cap: "round", join: "round", ...more } });
const loop = (id, cx, cy, r, stroke, more = {}) => ({ id, type: "circle", cx, cy, r, ...more, stroke });

const stops = (...list) => list.map(([offset, color]) => ({ offset, color }));
const linear = (x1, y1, x2, y2, ...list) => ({ type: "linearGradient", x1, y1, x2, y2, stops: stops(...list) });
const radial = (cx, cy, r, ...list) => ({ type: "radialGradient", cx, cy, r, stops: stops(...list) });
const instance = (id, componentId, transform, more = {}) => ({ id, type: "instance", componentId, ...(transform && { transform }), ...more });

/** `keys` are `[time, value, ease to the next key]`. */
const track = (nodeId, property, ...keys) => ({
  nodeId,
  property,
  keyframes: keys.map(([t, value, ease]) => ({ t: round(t, 1), value: typeof value === "number" ? round(value, 3) : value, ...(ease && { ease }) })),
});
const scale = (id, ...keys) => ["scaleX", "scaleY"].map((p) => track(id, p, ...keys));
/** There and back again, over the whole of a loop. */
const sway = (length, low, high) => [[0, low, SINE], [length / 2, high, SINE], [length, low]];
const timeline = (id, durationMs, loop, tracks) => ({ id, durationMs, loop, tracks: tracks.flat(Infinity) });
const states = (...ids) => ids.map((id) => ({ id, timelineId: id }));

const when = (input, value) => [{ input, op: "eq", value }];
const fired = (input) => [{ input, op: "triggered" }];
const go = (from, to, conditions, blendMs, exitTime) => ({ from, to, conditions, blendMs, ...(exitTime !== undefined && { exitTime }) });
const bool = (name) => ({ name, type: "bool", default: false });
const trigger = (name) => ({ name, type: "trigger" });

/**
 * A press that turns a bool on, and the next one off. A listener can only set a value, so there are
 * two unseen areas, and the one that would change nothing is far away. `on` goes in every timeline
 * where the bool is on.
 */
const toggle = (input, size) => {
  const AWAY = 1e6;
  return {
    node: group("press", [rect("press-on", 0, 0, size, size, 0, INK), rect("press-off", 0, 0, size, size, 0, INK, { transform: { x: AWAY } })], undefined, { opacity: 0 }),
    on: [track("press-on", "x", [0, AWAY]), track("press-off", "x", [0, 0])],
    listeners: [["press-on", true], ["press-off", false]].map(([targetNodeId, value]) => ({ targetNodeId, event: "pointerDown", action: { setBool: { input, value } } })),
  };
};

/** Nodes, tracks and transitions on one line each: easy to read, and to compare in git. */
function save(file, doc) {
  const oneLine = (v) => JSON.stringify(v).replaceAll('":', '": ').replaceAll(',"', ', "').replaceAll("},{", "}, {");
  const put = (v, indent) => {
    const flat = oneLine(v);
    if (flat.length + indent.length < 118 || typeof v !== "object") return flat;
    const inner = `${indent}  `;
    if (Array.isArray(v)) return `[\n${v.map((x) => inner + put(x, inner)).join(",\n")}\n${indent}]`;
    return `{\n${Object.entries(v).map(([k, x]) => `${inner}"${k}": ${put(x, inner)}`).join(",\n")}\n${indent}}`;
  };
  writeFileSync(new URL(`../demo/animations/${file}`, import.meta.url), `${put({ version: 1, ...doc }, "")}\n`);
}

/** Four points that twinkle on a clock of their own. */
const twinkle = (fill) => ({
  id: "star", name: "Star", width: 24, height: 24,
  nodes: [path("shape", star4(12, 3), fill)],
  timelines: [timeline("twinkle", 2400, "loop", [
    scale("shape", [0, 0.6, SINE], [900, 1, SINE], [2400, 0.6]),
    track("shape", "opacity", [0, 0.45, SINE], [900, 1, SINE], [2400, 0.45]),
  ])],
});

// ── 1. Compass: a needle that swings to the north-east, and an arc that measures how far ─────────

{
  const C = 160;
  const pivot = { pivotX: C, pivotY: C };
  const BEARING = 45;
  const tick = (angle, from, to) => `M${xy([polar(C, C, from, angle - 90)])}L${xy([polar(C, C, to, angle - 90)])}`;
  const every = (step, from, to, keep) => range(360 / step, (i) => i * step).filter(keep).map((a) => tick(a, from, to)).join("");
  const [LONG, WIDE] = [76, 15];
  const half = (tip, side) => polygon([[C, C + tip * LONG], [C + side * WIDE, C], [C, C]]);
  const needle = [
    path("north-lit", half(-1, -1), SIGNAL), path("north-shade", half(-1, 1), RUST),
    path("south-lit", half(1, -1), STONE), path("south-shade", half(1, 1), SLATE),
  ];
  const outline = polygon([[C, C - LONG], [C + WIDE, C], [C, C + LONG], [C - WIDE, C]]);
  const marker = polar(C, C, 121, BEARING - 90);
  // The shadow lies a little below the needle, and turns with it.
  const swing = (...keys) => ["needle", "shadow"].map((id) => track(id, "rotation", ...keys));

  save("compass.rivlet.json", {
    name: "Compass",
    artboard: { width: 320, height: 320 },
    nodes: [
      circle("bezel", C, C, 136, INK),
      loop("scale", C, C, 121, { color: "#ffffff24", width: 6 }),
      loop("bearing-arc", C, C, 121, { width: 8, cap: "round", trimEnd: 0, gradient: linear(C, 40, 250, 90, [0, GOLD], [1, SIGNAL]) }, { transform: { ...pivot, rotation: -90 } }),
      circle("bearing-dot", ...marker.map((v) => round(v)), 9, PAPER, { transform: { pivotX: round(marker[0]), pivotY: round(marker[1]), scaleX: 0, scaleY: 0 } }),
      circle("dial", C, C, 106, PAPER),
      line("minor-ticks", every(10, 90, 97, (a) => a % 30), STONE, 2),
      line("major-ticks", every(30, 86, 97, (a) => a % 90), SLATE, 3),
      line("cardinal-ticks", every(90, 82, 97, (a) => a > 0), INK, 5),
      path("north-mark", polygon([[C, 58], [C + 9, 76], [C - 9, 76]]), SIGNAL),
      group("shadow", [path("shadow-shape", outline, `${INK}22`)], { ...pivot, x: 3, y: 7 }),
      group("needle", needle, pivot),
      circle("hub", C, C, 13, INK),
      circle("jewel", C, C, 5, GOLD),
    ],
    timelines: [
      // Never quite still: a needle on a pin feels every little pull.
      timeline("drift", 5200, "loop", [swing([0, 0, SINE], [900, 3.4, SINE], [1900, -1.6, SINE], [3100, 2, SINE], [4300, -3, SINE], [5200, 0])]),
      timeline("seek", 1300, "once", [
        swing([0, 0, spring(150, 8.5)], [1300, BEARING]),
        // Once around the dial, and it comes to rest between north and the needle.
        track("bearing-arc", "trimOffset", [0, -1, SINE], [860, 0]),
        track("bearing-arc", "trimEnd", [0, 0, OUT], [340, 0.34, IN_OUT], [860, BEARING / 360]),
        scale("bearing-dot", [640, 0, spring(320, 14)], [1200, 1]),
      ]),
      timeline("settle", 1300, "once", [swing([0, 0, SINE], [380, -13, SINE], [700, 7, SINE], [980, -2.6, SINE], [1300, 0])]),
    ],
    stateMachine: {
      inputs: [bool("isHovered")],
      initialState: "idle",
      states: [{ id: "idle", timelineId: "drift" }, { id: "hover", timelineId: "seek" }, { id: "settle", timelineId: "settle" }],
      transitions: [
        go("idle", "hover", when("isHovered", true), 120),
        go("hover", "settle", when("isHovered", false), 360),
        go("settle", "hover", when("isHovered", true), 160),
        go("settle", "idle", [], 0, 1),
      ],
    },
  });
}

// ── 2. Paper plane: leaves through one corner of the sky, and comes back through the other ───────

{
  const [X, Y, HEADING] = [166, 160, -40];
  /** What a `cubicBezier` ease does, for following the plane with its trail. */
  const eased = ({ cubicBezier: [x1, y1, x2, y2] }, p) => {
    const at = (c1, c2, t) => 3 * (1 - t) ** 2 * t * c1 + 3 * (1 - t) * t ** 2 * c2 + t ** 3;
    let [lo, hi] = [0, 1];
    for (let n = 0; n < 40; n++) {
      const middle = (lo + hi) / 2;
      if (at(x1, x2, middle) < p) lo = middle; else hi = middle;
    }
    return at(y1, y2, lo);
  };
  const valueAt = (keys, t) => {
    const i = Math.max(0, keys.findLastIndex(([at]) => at <= t));
    const [from, to] = [keys[i], keys[i + 1]];
    return to ? from[1] + (to[1] - from[1]) * eased(from[2], (t - from[0]) / (to[0] - from[0])) : from[1];
  };
  /** Dashes along a flight, and the keys that let them appear behind the plane. */
  const trailOf = (xs, ys, start, end) => {
    const STEPS = 120;
    const points = range(STEPS + 1, (i) => start + ((end - start) * i) / STEPS).map((t) => [valueAt(xs, t), valueAt(ys, t), t]);
    const far = [0];
    for (let i = 1; i <= STEPS; i++) far.push(far[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
    const total = far[STEPS];
    const pointAt = (d) => {
      const i = Math.min(STEPS, Math.max(1, far.findIndex((f) => f >= d)));
      const part = (d - far[i - 1]) / (far[i] - far[i - 1] || 1);
      return [0, 1].map((k) => points[i - 1][k] + (points[i][k] - points[i - 1][k]) * part);
    };
    const [DASH, GAP, TAIL] = [9, 13, 44];
    const dashes = range(Math.floor(total / (DASH + GAP)), (i) => i * (DASH + GAP));
    return {
      d: dashes.map((at) => `M${xy([pointAt(at)])}L${xy([pointAt(at + DASH)])}`).join(""),
      keys: range(9, (i) => (i * STEPS) / 8).map((i) => [points[i][2], Math.min(1, Math.max(0, (far[i] - TAIL) / total)), "linear"]),
    };
  };

  const [LEAVE, GONE, BACK, HOME] = [200, 640, 760, 1700];
  const out = { x: [[LEAVE, X - 15, { cubicBezier: [0.5, 0, 0.9, 0.6] }], [GONE, 392]], y: [[LEAVE, Y + 13, { cubicBezier: [0.7, 0, 0.95, 0.4] }], [GONE, -96]] };
  const home = { x: [[BACK, -96, { cubicBezier: [0.2, 0.6, 0.35, 1] }], [HOME, X]], y: [[BACK, 292, { cubicBezier: [0.25, 0.8, 0.4, 1] }], [1360, Y - 12, SINE], [HOME, Y]] };
  const [away, back] = [trailOf(out.x, out.y, LEAVE, GONE), trailOf(home.x, home.y, BACK, HOME)];
  const flight = (axis, rest) => track("flight", axis, [0, rest, OUT], ...out[axis].slice(0, 1), [GONE, out[axis][1][1], "hold"], ...home[axis]);

  // Drawn flying to the right, seen from above. The two wings fold about the middle crease.
  const wing = (side) => group(side < 0 ? "wing-far" : "wing-near", side < 0
    ? [path("wing-far-top", polygon([[82, 0], [-64, -62], [-42, -12]]), PAPER), path("wing-far-fold", polygon([[82, 0], [-64, -62], [-55, -41]]), "#dfe9e2")]
    : [path("wing-near-top", polygon([[82, 0], [-64, 62], [-42, 12]]), "#cfe6dc"), path("wing-near-fold", polygon([[82, 0], [-64, 62], [-55, 41]]), "#b2d6c9")]);
  const keel = [path("keel-far", polygon([[82, 0], [-42, -12], [-28, 0]]), SIGNAL), path("keel-near", polygon([[82, 0], [-28, 0], [-42, 12]]), RUST)];
  const WIND = [[-34, -72, -128], [0, -52, -118], [34, -72, -138]];
  const wind = WIND.map(([y, from, to], i) => line(`wind-${i + 1}`, `M${from} ${y}H${to}`, i === 1 ? GOLD : MINT, 5, { trimEnd: 0 }));
  const cloud = (id, x, y, size, opacity) => group(id, [path(`${id}-shape`, "M-34 14A14 14 0 0 1 -32 -14A20 20 0 0 1 4 -22A17 17 0 0 1 32 -10A12 12 0 0 1 34 14Z", PAPER)], { x, y, scaleX: size, scaleY: size }, { opacity });

  save("paper-plane.rivlet.json", {
    name: "Paper plane",
    artboard: { width: 320, height: 320 },
    nodes: [
      group("window", [
        rect("sky", 24, 24, 272, 272, 0, linear(60, 24, 220, 296, [0, PETROL], [1, TEAL])),
        circle("sun", 90, 92, 20, GOLD),
        cloud("cloud-high", 226, 88, 0.8, 0.2),
        cloud("cloud-low", 92, 244, 1.15, 0.26),
        line("trail-away", away.d, PAPER, 5, { trimEnd: 0 }, { opacity: 0.85 }),
        line("trail-home", back.d, PAPER, 5, { trimEnd: 0 }, { opacity: 0.85 }),
        group("flight", [group("plane", [...wind, ...[-1, 1].map(wing), ...keel], { rotation: HEADING })], { x: X, y: Y }),
      ], undefined, { clipPath: { type: "rect", x: 24, y: 24, w: 272, h: 272, rx: 68 } }),
    ],
    timelines: [
      timeline("idle", 4200, "loop", [
        track("flight", "y", ...sway(4200, Y, Y - 7)),
        track("plane", "rotation", ...sway(4200, HEADING, HEADING - 3)),
        track("cloud-high", "x", ...sway(4200, 226, 220)),
        track("cloud-low", "x", ...sway(4200, 92, 98)),
      ]),
      timeline("hover", 900, "loop", [
        track("flight", "x", ...sway(900, X + 8, X + 12)),
        track("flight", "y", [0, Y - 8, SINE], [225, Y - 11, SINE], [450, Y - 7, SINE], [675, Y - 10, SINE], [900, Y - 8]),
        track("plane", "rotation", ...sway(900, HEADING - 9, HEADING - 6)),
        // Rolled to one side: the far wing is seen on edge, and the near one flat.
        track("wing-far", "scaleY", ...sway(900, 0.62, 0.72)),
        track("wing-near", "scaleY", ...sway(900, 1.12, 1.04)),
        ...WIND.flatMap((_, i) => {
          const at = [140, 0, 280][i];
          return [
            track(`wind-${i + 1}`, "trimEnd", [at, 0, OUT], [at + 330, 1]),
            track(`wind-${i + 1}`, "trimStart", [at + 170, 0, IN_OUT], [at + 600, 1]),
          ];
        }),
        track("cloud-high", "x", ...sway(900, 210, 206)),
        track("cloud-low", "x", ...sway(900, 80, 76)),
      ]),
      timeline("launch", 1900, "once", [
        flight("x", X), flight("y", Y),
        track("plane", "rotation", [0, HEADING, OUT], [LEAVE, HEADING + 8, IN], [GONE, HEADING - 26, "hold"], [BACK, HEADING - 14, SINE], [1300, HEADING + 13, SINE], [HOME, HEADING]),
        track("wing-far", "scaleY", [0, 1, OUT], [LEAVE, 0.8, IN], [GONE, 0.45, "hold"], [BACK, 0.6, OUT], [HOME, 1]),
        track("wing-near", "scaleY", [0, 1, OUT], [LEAVE, 0.8, IN], [GONE, 1.15, "hold"], [BACK, 1.15, OUT], [HOME, 1]),
        track("wind-1", "trimEnd", [LEAVE, 0, OUT], [LEAVE + 200, 1]), track("wind-1", "trimStart", [GONE - 100, 0], [GONE, 1]),
        track("wind-3", "trimEnd", [LEAVE, 0, OUT], [LEAVE + 200, 1]), track("wind-3", "trimStart", [GONE - 100, 0], [GONE, 1]),
        track("trail-away", "trimEnd", ...away.keys, [GONE + 60, 1]),
        track("trail-away", "trimStart", [GONE - 40, 0, IN_OUT], [1240, 1]),
        track("trail-home", "trimEnd", ...back.keys),
        track("trail-home", "trimStart", [1080, 0, IN_OUT], [1880, 1]),
        // The sky answers: what is near moves the most.
        track("cloud-high", "x", [0, 226, OUT], [LEAVE, 230, OUT], [900, 186, SINE], [1900, 226]),
        track("cloud-low", "x", [0, 92, OUT], [LEAVE, 98, OUT], [900, 34, SINE], [1900, 92]),
        track("sun", "x", [LEAVE, 0, OUT], [900, -7, SINE], [1900, 0]),
      ]),
    ],
    stateMachine: {
      inputs: [bool("isHovered"), trigger("clickTrigger")],
      initialState: "idle",
      states: states("idle", "hover", "launch"),
      transitions: [
        go("*", "launch", fired("clickTrigger"), 90),
        go("idle", "hover", when("isHovered", true), 260),
        go("hover", "idle", when("isHovered", false), 420),
        // Once it is off it always comes home before anything else happens.
        go("launch", "hover", when("isHovered", true), 260, 1),
        go("launch", "idle", when("isHovered", false), 260, 1),
      ],
    },
  });
}

// ── 3. Theme orb: the sun closes to a crescent, and a bool remembers which it is ─────────────────

{
  const C = 160;
  const center = { x: C, y: C };
  const R = 60;
  // The light side goes from one tip to the other in six curves. The last three either finish the
  // circle or cut back through it, so only the bite moves.
  const [FACING, OPEN] = [-42, 63];
  const tips = [FACING + OPEN, FACING - OPEN + 360];
  const lit = `M${xy([polar(0, 0, R, tips[0])])}${arc(0, 0, R, ...tips, 6)}`;
  const sun = `${lit}${arc(0, 0, R, tips[1], tips[0] + 360, 3)}Z`;
  const SHIFT = 30;
  const [across, along] = [R * Math.sin(OPEN / DEG), R * Math.cos(OPEN / DEG) - SHIFT];
  const [bx, by] = polar(0, 0, SHIFT, FACING);
  const edge = Math.atan2(across, along) * DEG;
  const moon = `${lit}${arc(bx, by, Math.hypot(across, along), FACING - edge, FACING + edge - 360, 3)}Z`;

  // From yellow straight to petrol goes by way of olive. The sky goes by way of coral.
  const [DAY, GLOAMING] = ["#ffd36b", "#e97f5b"];
  const press = toggle("isDark", 320);
  const ray = {
    id: "ray", name: "Ray", width: 12, height: 26,
    nodes: [rect("beam", -5.5, -107, 11, 23, 5.5, SIGNAL, { transform: { pivotX: 0, pivotY: -82 } })],
    timelines: [timeline("breathe", 1600, "loop", [track("beam", "scaleY", [0, 0.8, SINE], [800, 1.12, SINE], [1600, 0.8])])],
  };
  const rays = range(8, (i) => instance(`ray-${i + 1}`, "ray", { rotation: i * 45 }, { timeOffsetMs: i % 2 ? 800 : 0 }));
  const sky = [[92, 88, 0.95], [226, 70, 0.7], [244, 150, 1.1], [214, 236, 0.75], [76, 176, 0.6], [146, 54, 0.5], [128, 262, 0.65]];
  const stars = sky.map(([x, y, size], i) => instance(`star-${i + 1}`, "star", { x, y, scaleX: size, scaleY: size }, { timeOffsetMs: i * 530, speed: round(0.8 + (i % 3) * 0.2) }));
  const craters = [[142, 43, 6.5], [103, 47, 4], [181, 46, 4.5]].map(([a, r, size], i) => circle(`crater-${i + 1}`, ...polar(0, 0, r, a).map((v) => round(v)), size, STONE));

  /** The night, as every timeline that is all of it shows it. */
  const night = [
    track("sky", "fillColor", [0, PETROL]), track("sunlight", "opacity", [0, 0]), track("moonlight", "opacity", [0, 1]), track("stars", "opacity", [0, 1]),
    track("orb", "d", [0, moon]), track("orb", "fillColor", [0, PAPER]), track("craters", "opacity", [0, 1]), track("rays", "opacity", [0, 0]), scale("rays", [0, 0.6]),
    press.on,
  ];

  save("theme-orb.rivlet.json", {
    name: "Theme orb",
    artboard: { width: 320, height: 320 },
    components: [ray, twinkle(PAPER)],
    nodes: [
      circle("sky", C, C, 140, DAY),
      circle("sunlight", C, C, 138, radial(C, C, 138, [0.36, "#ff8a3ccc"], [0.68, "#ffab4a55"], [1, "#ffd36b00"]), { transform: { pivotX: C, pivotY: C } }),
      circle("moonlight", C, C, 138, radial(C, C, 138, [0, `${MINT}4d`], [0.62, `${TEAL}40`], [1, `${TEAL}00`]), { opacity: 0, transform: { pivotX: C, pivotY: C } }),
      group("stars", stars, { pivotX: C, pivotY: C }, { opacity: 0 }),
      group("rays", rays, center),
      group("body", [path("orb", sun, SIGNAL), group("craters", craters, undefined, { opacity: 0 })], { ...center, rotation: 70 }),
      press.node,
    ],
    timelines: [
      // Eight rays: an eighth of a turn looks like none, so the loop has no seam.
      timeline("day", 9000, "loop", [track("rays", "rotation", [0, 0], [9000, 45]), scale("sunlight", ...sway(9000, 1, 0.88))]),
      timeline("day-hover", 2600, "loop", [track("rays", "rotation", [0, 0], [2600, 45]), scale("rays", [0, 1.09]), scale("body", ...sway(2600, 1.05, 1.09))]),
      timeline("dusk", 1300, "once", [
        track("sky", "fillColor", [60, DAY, SINE], [300, GLOAMING, SINE], [700, PETROL]),
        track("sunlight", "opacity", [0, 1, OUT], [420, 0]), scale("sunlight", [0, 1, OUT], [420, 0.7]),
        track("moonlight", "opacity", [360, 0, SINE], [1000, 1]),
        track("rays", "rotation", [0, 0, IN], [420, 70]), scale("rays", [0, 1, IN], [420, 0.6]), track("rays", "opacity", [160, 1, OUT], [420, 0]),
        track("orb", "d", [120, sun, spring(120, 13)], [1100, moon]),
        track("orb", "fillColor", [120, SIGNAL, IN_OUT], [560, PAPER]),
        track("body", "rotation", [60, 70, spring(70, 9)], [1300, 0]),
        scale("body", [0, 1, OUT], [180, 0.88, spring(200, 11)], [1000, 1]),
        track("craters", "opacity", [460, 0, SINE], [800, 1]),
        track("stars", "opacity", [0, 0, "hold"], [320, 1]),
        ...sky.flatMap(([, , size], i) => {
          const t = 340 + i * 70;
          return [...scale(`star-${i + 1}`, [t, 0.1, spring(240, 12)], [t + 500, size]), track(`star-${i + 1}`, "opacity", [t, 0, OUT], [t + 160, 1])];
        }),
        press.on,
      ]),
      timeline("night", 7000, "loop", [night, track("body", "rotation", ...sway(7000, 0, -5))]),
      timeline("night-hover", 3200, "loop", [night, track("body", "rotation", ...sway(3200, -8, -16)), scale("body", [0, 1.08]), scale("stars", [0, 1.04]), track("stars", "rotation", ...sway(3200, 4, 8))]),
      timeline("dawn", 1200, "once", [
        track("sky", "fillColor", [0, PETROL, SINE], [260, GLOAMING, SINE], [600, DAY]),
        track("moonlight", "opacity", [0, 1, OUT], [320, 0]), track("stars", "opacity", [0, 1, "hold"], [400, 0]),
        track("sunlight", "opacity", [200, 0, OUT], [760, 1]), scale("sunlight", [200, 0.7, spring(120, 11)], [1200, 1]),
        ...sky.flatMap(([, , size], i) => [...scale(`star-${i + 1}`, [i * 25, size, IN], [i * 25 + 220, 0.1]), track(`star-${i + 1}`, "opacity", [i * 25, 1, IN], [i * 25 + 220, 0])]),
        track("craters", "opacity", [0, 1, OUT], [180, 0]),
        track("orb", "d", [60, moon, spring(150, 14)], [1000, sun]),
        track("orb", "fillColor", [60, PAPER, IN_OUT], [440, SIGNAL]),
        track("body", "rotation", [0, 0, OUT], [900, 70]),
        scale("body", [0, 1, OUT], [160, 0.9, spring(210, 11)], [1000, 1]),
        track("rays", "opacity", [300, 0, OUT], [480, 1]), scale("rays", [300, 0.6, spring(210, 12)], [1200, 1]), track("rays", "rotation", [300, -50, OUT], [1200, 0]),
      ]),
    ],
    stateMachine: {
      inputs: [bool("isDark"), bool("isHovered")],
      initialState: "day",
      states: states("day", "day-hover", "dusk", "night", "night-hover", "dawn"),
      transitions: [
        ...["day", "day-hover"].map((from) => go(from, "dusk", when("isDark", true), 120)),
        ...["night", "night-hover"].map((from) => go(from, "dawn", when("isDark", false), 120)),
        // Someone who changes their mind goes straight back from where it is.
        go("dusk", "day", when("isDark", false), 460), go("dawn", "night", when("isDark", true), 460),
        go("dusk", "night", [], 260, 1), go("dawn", "day", [], 200, 1),
        go("day", "day-hover", when("isHovered", true), 260), go("day-hover", "day", when("isHovered", false), 360),
        go("night", "night-hover", when("isHovered", true), 300), go("night-hover", "night", when("isHovered", false), 420),
      ],
      listeners: press.listeners,
    },
  });
}

// ── 4. Bell: the clapper hangs from a pivot of its own, and comes after ───────────────────────────

{
  const [X, TOP] = [160, 74];
  const hang = { pivotX: X, pivotY: TOP };
  const shell = "M160 82C121 82 106 111 106 146V172C106 193 96 201 87 214H233C224 201 214 193 214 172V146C214 111 199 82 160 82Z";
  const [DX, DY] = [214, 98];
  const dot = { pivotX: DX, pivotY: DY };
  const sound = [[112, 25], [134, 29]].flatMap(([r, wide], i) => [["left", 180], ["right", 0]].map(([side, middle]) => {
    const from = polar(X, 152, r, middle - wide);
    return line(`sound-${side}-${i + 1}`, `M${xy([from])}${arc(X, 152, r, middle - wide, middle + wide, 2)}`, i ? MINT : TEAL, 8, { trimStart: 0.5, trimEnd: 0.5 });
  }));
  /** From the middle of each arc and out to both ends, and then gone the same way. */
  const ringOut = (at, reach) => sound.flatMap(({ id }) => {
    const t = at + (id.endsWith("2") ? 110 : 0);
    return [
      track(id, "trimStart", [t, 0.5, OUT], [t + 300, 0.5 - reach / 2]), track(id, "trimEnd", [t, 0.5, OUT], [t + 300, 0.5 + reach / 2]),
      track(id, "opacity", [t + 260, 1, SINE], [t + 620, 0]),
    ];
  });
  const pulse = (at) => [
    track("pulse", "opacity", [at, 0, "hold"], [at + 10, 0.9, OUT], [at + 640, 0]),
    scale("pulse", [at, 0.8, OUT], [at + 640, 2.1]),
  ];

  save("bell.rivlet.json", {
    name: "Bell",
    artboard: { width: 320, height: 320 },
    nodes: [
      group("sound", sound),
      group("bell", [
        group("clapper", [line("rod", "M160 150V226", INK, 7), circle("ball", X, 236, 17, INK)], { pivotX: X, pivotY: 120 }),
        loop("handle", X, 72, 13, { color: INK, width: 9 }),
        group("shell", [
          path("shell-lit", shell, GOLD),
          rect("shell-shade", 172, 76, 70, 144, 0, "#f2a51d"),
          line("shine", "M127 178V146C127 125 134 112 147 106", "#fff0c2", 9),
        ], undefined, { clipPath: shell }),
        rect("rim", 76, 206, 168, 17, 8.5, INK),
      ], hang),
      loop("pulse", DX, DY, 20, { color: SIGNAL, width: 5 }, { opacity: 0, transform: dot }),
      circle("dot", DX, DY, 19, SIGNAL, { transform: dot }),
    ],
    timelines: [
      timeline("ring", 1700, "once", [
        track("bell", "rotation", [0, 0, OUT], [130, 13, spring(230, 4.4)], [1700, 0]),
        track("clapper", "rotation", [40, 0, OUT], [190, -17, spring(200, 3.6)], [1700, 0]),
        ringOut(170, 0.8),
        scale("dot", [120, 1, OUT], [240, 1.22, spring(300, 12)], [900, 1]),
        pulse(180),
      ]),
      timeline("strike", 1900, "once", [
        track("bell", "rotation", [0, 0, OUT], [110, -23, spring(260, 4)], [1900, 0]),
        track("clapper", "rotation", [30, 0, OUT], [170, 30, spring(215, 3.2)], [1900, 0]),
        track("bell", "scaleY", [0, 1, OUT], [90, 0.93, spring(340, 11)], [800, 1]),
        track("bell", "scaleX", [0, 1, OUT], [90, 1.05, spring(340, 11)], [800, 1]),
        ringOut(110, 1),
        scale("dot", [60, 1, OUT], [170, 1.45, spring(280, 10)], [1000, 1]),
        pulse(110),
      ]),
      // While someone stays, the dot goes on asking for attention.
      timeline("waiting", 1800, "loop", [pulse(500), scale("dot", [420, 1, OUT], [540, 1.12, spring(280, 13)], [1200, 1])]),
    ],
    stateMachine: {
      inputs: [bool("isHovered"), trigger("clickTrigger")],
      initialState: "idle",
      states: [{ id: "idle" }, ...states("ring", "strike", "waiting")],
      transitions: [
        go("strike", "strike", fired("clickTrigger"), 90),
        go("*", "strike", fired("clickTrigger"), 70),
        go("idle", "ring", when("isHovered", true), 60),
        go("ring", "idle", when("isHovered", false), 420),
        go("ring", "waiting", [], 0, 1),
        go("waiting", "idle", when("isHovered", false), 260),
        go("strike", "waiting", when("isHovered", true), 0, 1),
        go("strike", "idle", [], 0, 1),
      ],
    },
  });
}

// ── 5. Spark: an emblem that listens for the pointer itself, with a turbo ───────────────────────

{
  const MID = 160;
  const pivot = { pivotX: MID, pivotY: MID };
  // Eight corners, long and short by turns, clockwise from the top. All shapes have as many, so that
  // they morph without twisting.
  const corners = (cx, cy, long, short, turn = 0) => Array.from({ length: 8 }, (_, i) => {
    const [a, r] = [(i * 45 - 90 + turn) / DEG, i % 2 ? short : long];
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  });
  const star = (...at) => polygon(corners(...at));
  /** The same corners with curves between them. 0 is straight lines. */
  const softStar = (long, short, soft) => {
    const p = corners(MID, MID, long, short);
    const at = (i) => p[(i + 8) % 8];
    const ahead = (i, way) => [0, 1].map((k) => round(at(i)[k] + (way * (at(i + 1)[k] - at(i - 1)[k]) * soft) / 2));
    const curve = (i) => `C${ahead(i, 1).join(" ")} ${ahead(i + 1, -1).join(" ")} ${at(i + 1).map((v) => round(v)).join(" ")}`;
    return `M${p[0].map((v) => round(v)).join(" ")}${p.map((_, i) => curve(i)).join("")}Z`;
  };
  const core = { idle: softStar(56, 36, 0.38), hovered: softStar(74, 24, 0.14), burst: softStar(86, 17, 0.08), pressed: softStar(44, 38, 0.48) };
  const jewel = { idle: star(MID, MID, 22, 13, 45), hovered: star(MID, MID, 28, 10, 45), burst: star(MID, MID, 34, 8, 45) };
  const rays = Array.from({ length: 8 }, (_, i) => {
    const [cos, sin] = [Math.cos((i * 45) / DEG), Math.sin((i * 45) / DEG)];
    return `M${round(MID + cos * 78)} ${round(MID + sin * 78)}L${round(MID + cos * 126)} ${round(MID + sin * 126)}`;
  }).join("");

  const FAST = { cubicBezier: [0.16, 1, 0.3, 1] };
  const [SNAPPY, BOUNCY] = [spring(260, 16), spring(340, 13)];
  const diagonal = (from, to, ...list) => linear(from, from, to, to, ...list);
  const ring = (id, r, stroke, more) => loop(id, MID, MID, r, stroke, more);

  const glint = {
    id: "mini-spark", name: "Mini spark", width: 24, height: 24,
    nodes: [path("glint", star(12, 12, 9, 2.6), PAPER, { transform: { pivotX: 12, pivotY: 12 } })],
    timelines: [timeline("twinkle", 1800, "loop", [
      scale("glint", [0, 0.45, SINE], [700, 1.15, SINE], [1800, 0.45]),
      track("glint", "rotation", [0, 0], [1800, 90]),
      track("glint", "opacity", [0, 0.35, SINE], [700, 1, SINE], [1800, 0.35]),
    ])],
  };
  const orbit = [[68, 68, 1, 0, 1], [228, 68, 0.8, 450, 1.25], [228, 228, 1, 900, 0.9], [68, 228, 0.75, 1350, 1.1]]
    .map(([x, y, scale, timeOffsetMs, speed], i) =>
      instance(`spark-${i + 1}`, "mini-spark", { x, y, pivotX: 12, pivotY: 12, scaleX: scale, scaleY: scale }, { timeOffsetMs, speed }));

  save("spark.rivlet.json", {
    name: "Spark",
    artboard: { width: 320, height: 320, background: PETROL },
    components: [glint],
    nodes: [
      circle("glow", MID, MID, 132, radial(MID, MID, 132, [0, `${GOLD}55`], [0.48, `${SIGNAL}28`], [1, `${PETROL}00`]), { opacity: 0.55, transform: pivot }),
      ring("track-ring", 112, { color: PAPER, width: 1.25 }, { opacity: 0.22 }),
      ring("energy-arc", 112, { width: 3.5, cap: "round", trimEnd: 0.28, gradient: diagonal(48, 272, [0, SIGNAL], [0.5, GOLD], [1, MINT]) }, { transform: { ...pivot, rotation: -90 } }),
      ring("inner-arc", 86, { color: PAPER, width: 1.75, cap: "round", trimEnd: 0.18 }, { opacity: 0.55, transform: { ...pivot, rotation: 45 } }),
      ring("shockwave", 60, { color: GOLD, width: 4 }, { opacity: 0, transform: { ...pivot, scaleX: 0.7, scaleY: 0.7 } }),
      group("orbit", orbit, pivot),
      { id: "burst-rays", type: "path", d: rays, opacity: 0, transform: pivot, stroke: { color: GOLD, width: 3, cap: "round", trimEnd: 0 } },
      group("emblem", [
        path("core", core.idle, diagonal(95, 225, [0, GOLD], [0.6, SIGNAL], [1, RUST]), { transform: pivot, stroke: { color: `${PAPER}cc`, width: 2, join: "round" } }),
        group("sheen", [
          { id: "sheen-bar", type: "rect", x: 50, y: 80, w: 24, h: 160, rx: 12, opacity: 0.22, fill: "#ffffff", transform: { x: -70, rotation: 24, pivotX: 62, pivotY: MID } },
        ], undefined, { clipPath: { type: "circle", cx: MID, cy: MID, r: 54 } }),
        path("jewel", jewel.idle, PETROL, { transform: pivot, stroke: { color: PAPER, width: 1.75, join: "round" } }),
        circle("dot", MID, MID, 6.5, GOLD, { transform: pivot }),
      ], pivot),
    ],
    timelines: [
      timeline("idle", 3600, "loop", [
        scale("glow", ...sway(3600, 0.92, 1.05)),
        track("energy-arc", "trimOffset", [0, 0], [3600, 1]),
        track("energy-arc", "trimEnd", ...sway(3600, 0.24, 0.38)),
        track("inner-arc", "trimOffset", [0, 1], [3600, 0]),
        track("orbit", "rotation", [0, 0], [3600, 90]),
        track("emblem", "y", ...sway(3600, -3, 3)),
        track("core", "d", [0, core.idle]),
        track("jewel", "d", [0, jewel.idle]),
        track("sheen-bar", "x", [1100, -75, SINE], [2100, 235]),
      ]),
      timeline("hovered", 1400, "loop", [
        scale("glow", ...sway(1400, 1.14, 1.24)),
        track("glow", "opacity", [0, 0.9]),
        track("energy-arc", "trimEnd", ...sway(1400, 0.72, 0.88)),
        track("energy-arc", "trimOffset", [0, 0], [1400, 1]),
        track("inner-arc", "trimEnd", [0, 0.65]),
        track("inner-arc", "trimOffset", [0, 1], [1400, 0]),
        track("orbit", "rotation", [0, 0], [1400, 180]),
        scale("emblem", ...sway(1400, 1.08, 1.13)),
        track("emblem", "rotation", ...sway(1400, 0, 12)),
        track("core", "d", [0, core.hovered]),
        track("jewel", "d", [0, jewel.hovered]),
        track("jewel", "rotation", [0, 0], [1400, -90]),
        scale("dot", ...sway(1400, 1.15, 1.45)),
        track("sheen-bar", "x", [0, -75, FAST], [700, 235]),
      ]),
      timeline("burst", 850, "once", [
        track("core", "d", [0, core.pressed, BOUNCY], [180, core.burst, SNAPPY], [850, core.hovered]),
        track("jewel", "d", [0, jewel.idle, BOUNCY], [180, jewel.burst, SNAPPY], [850, jewel.hovered]),
        track("emblem", "rotation", [0, -14, BOUNCY], [850, 180]),
        scale("emblem", [0, 0.84, BOUNCY], [200, 1.24, SNAPPY], [850, 1.08]),
        scale("shockwave", [0, 0.75, FAST], [620, 2.35]),
        track("shockwave", "opacity", [0, 0.95, FAST], [620, 0]),
        track("shockwave", "strokeWidth", [0, 5, FAST], [620, 0.5]),
        track("burst-rays", "opacity", [0, 0], [80, 1, FAST], [680, 0]),
        track("burst-rays", "trimStart", [0, 0, FAST], [260, 0.15, FAST], [680, 1]),
        track("burst-rays", "trimEnd", [0, 0, FAST], [260, 1]),
        track("energy-arc", "trimEnd", [0, 1, FAST], [850, 0.72]),
        track("glow", "opacity", [0, 1, FAST], [850, 0.85]),
      ]),
    ],
    stateMachine: {
      inputs: [bool("isHovered"), bool("turbo"), trigger("clickTrigger")],
      initialState: "idle",
      states: [{ id: "idle", timelineId: "idle" }, { id: "hovered", timelineId: "hovered" }, { id: "turbo", timelineId: "hovered", speed: 2.2 }, { id: "burst", timelineId: "burst" }],
      transitions: [
        go("*", "burst", fired("clickTrigger"), 60),
        go("burst", "turbo", when("turbo", true), 220, 1),
        go("burst", "hovered", when("isHovered", true), 220, 1),
        go("burst", "idle", when("isHovered", false), 280, 1),
        go("idle", "turbo", when("turbo", true), 200),
        go("hovered", "turbo", when("turbo", true), 160),
        go("turbo", "hovered", [...when("turbo", false), ...when("isHovered", true)], 240),
        go("turbo", "idle", [...when("turbo", false), ...when("isHovered", false)], 280),
        go("idle", "hovered", when("isHovered", true), 220),
        go("hovered", "idle", when("isHovered", false), 280),
      ],
      listeners: [
        { event: "pointerEnter", action: { setBool: { input: "isHovered", value: true } } },
        { event: "pointerLeave", action: { setBool: { input: "isHovered", value: false } } },
        { event: "pointerDown", action: { fireTrigger: { input: "clickTrigger" } } },
      ],
    },
  });
}

// ── 6. Vinyl: a press puts the needle down, and a bool remembers that it plays ───────────────────

{
  const [X, Y, R] = [134, 160, 97];
  const disc = { pivotX: X, pivotY: Y };
  const press = toggle("isPlaying", 320);
  const [AX, AY] = [258, 84];
  const arm = { pivotX: AX, pivotY: AY };
  // The record looks the same after a third of a turn. It rests in the middle of one, so that it can
  // always run on a little when it stops, wherever it was.
  const [REST, FROM, TO, STOP] = [60, 120, 240, 300];
  const thirds = (r, wide, at) => range(3, (i) => at + i * 120).map((a) => `M${xy([polar(X, Y, r, a - wide / 2)])}${arc(X, Y, r, a - wide / 2, a + wide / 2, 1)}`).join("");
  const wedge = (a, wide) => polygon([[X, Y], polar(X, Y, 130, a - wide / 2), polar(X, Y, 130, a + wide / 2)]);
  const bar = {
    id: "bar", name: "Equaliser bar", width: 9, height: 34,
    nodes: [rect("level", 0, -34, 9, 34, 3, TEAL)],
    timelines: [timeline("bounce", 1150, "loop", [
      track("level", "scaleY", [0, 0.3, OUT], [160, 1, SINE], [380, 0.45, OUT], [560, 0.82, SINE], [820, 0.25, OUT], [960, 0.62, SINE], [1150, 0.3]),
    ])],
  };
  const BARS = [244, 257, 270];
  const NEEDLE = 20.5;
  const playing = [track("lamp", "fillColor", [0, SIGNAL]), track("levels", "opacity", [0, 1]), press.on];

  save("vinyl.rivlet.json", {
    name: "Vinyl",
    artboard: { width: 320, height: 320 },
    components: [bar],
    nodes: [
      rect("base-edge", 20, 44, 280, 244, 26, STONE),
      rect("base", 20, 36, 280, 242, 26, PAPER),
      circle("well", X, Y + 3, R + 7, "#dfe4de"),
      group("record", [
        circle("disc", X, Y, R, INK),
        ...[88, 78, 68, 58, 48].map((r, i) => loop(`groove-${i + 1}`, X, Y, r, { color: "#ffffff1c", width: 1.5 })),
        line("tracks", thirds(83, 34, 20) + thirds(63, 46, 74), "#ffffff4d", 2),
        circle("label", X, Y, 35, SIGNAL),
        line("label-marks", thirds(24, 62, 0), PAPER, 5),
        circle("label-ring", X, Y, 12, GOLD),
      ], { ...disc, rotation: REST }),
      // The light stays in the room while the record turns under it. Its edge is the record's own.
      group("light", [group("beams", [path("beam-wide", wedge(-52, 34) + wedge(128, 34), "#ffffff30"), path("beam-thin", wedge(-24, 9) + wedge(156, 9), "#ffffff24")], disc)],
        undefined, { clipPath: `M${X - R} ${Y}A${R} ${R} 0 1 1 ${X + R} ${Y}A${R} ${R} 0 1 1 ${X - R} ${Y}ZM${X - 35} ${Y}A35 35 0 1 0 ${X + 35} ${Y}A35 35 0 1 0 ${X - 35} ${Y}Z` }),
      circle("spindle", X, Y, 4, INK),
      circle("lamp", 46, 254, 6, STONE),
      group("equaliser", [
        ...BARS.map((x, i) => rect(`stub-${i + 1}`, x, 252, 9, 5, 2.5, STONE)),
        group("levels", BARS.map((x, i) => instance(`bar-${i + 1}`, "bar", { x, y: 257 }, { timeOffsetMs: i * 390, speed: [1, 1.25, 0.9][i] })), { pivotY: 257 }, { opacity: 0 }),
      ]),
      circle("arm-base", AX, AY, 22, "#dfe4de"),
      group("arm", [
        line("tube", `M${AX} ${AY - 16}V${AY + 88}L${AX - 11} ${AY + 116}`, SLATE, 7),
        rect("weight", AX - 9, AY - 36, 18, 22, 5, INK),
        path("head", polygon([[AX - 18, AY + 110], [AX - 5, AY + 115], [AX - 14, AY + 138], [AX - 27, AY + 133]]), SIGNAL, { stroke: { color: SIGNAL, width: 3, join: "round" } }),
        circle("arm-pin", AX, AY, 12, INK), circle("arm-cap", AX, AY, 5, GOLD),
      ], arm),
      press.node,
    ],
    timelines: [
      timeline("cue", 600, "once", [track("arm", "rotation", [0, 0, spring(240, 11)], [600, 5]), track("lamp", "fillColor", [0, STONE, OUT], [200, GOLD]), track("beams", "rotation", [0, 0, spring(120, 12)], [600, 6])]),
      timeline("start", 1100, "once", [
        track("record", "rotation", [0, REST, { cubicBezier: [0.45, 0, 0.7, 0.634] }], [1100, TO]),
        track("arm", "rotation", [0, 0, OUT], [140, -4, spring(85, 11)], [1050, NEEDLE]),
        // Lifted on its way over, and set down.
        scale("arm", [0, 1, OUT], [240, 1.05, SINE], [560, 1.05, spring(320, 15)], [1050, 1]),
        track("lamp", "fillColor", [0, STONE, OUT], [160, SIGNAL]),
        track("levels", "opacity", [640, 0, OUT], [760, 1]), track("levels", "scaleY", [640, 0.15, spring(200, 13)], [1100, 1]),
        press.on,
      ]),
      timeline("play", 600, "loop", [track("record", "rotation", [0, FROM], [600, TO]), track("arm", "rotation", ...sway(600, NEEDLE, NEEDLE + 0.5)), track("beams", "rotation", ...sway(600, 0, 3)), ...playing]),
      timeline("stop", 640, "once", [track("record", "rotation", [0, STOP])]),
    ],
    stateMachine: {
      inputs: [bool("isPlaying"), bool("isHovered")],
      initialState: "stopped",
      states: [{ id: "stopped" }, { id: "cue", timelineId: "cue" }, { id: "starting", timelineId: "start" }, { id: "playing", timelineId: "play" }, { id: "stopping", timelineId: "stop" }],
      transitions: [
        go("stopped", "starting", when("isPlaying", true), 100),
        go("cue", "starting", when("isPlaying", true), 100),
        go("starting", "stopping", when("isPlaying", false), 640),
        go("starting", "playing", [], 0, 1),
        go("playing", "stopping", when("isPlaying", false), 640),
        go("stopping", "stopped", [], 0, 1),
        go("stopped", "cue", when("isHovered", true), 60),
        go("cue", "stopped", when("isHovered", false), 320),
      ],
      listeners: press.listeners,
    },
  });
}

// ── 7. Rocket: comes up when the page scrolls there, and has a little left to give ───────────────

{
  const [W, H, X] = [400, 440, 200];
  const NIGHT = "#0a2f31";
  const hull = "M200 78C232 108 246 152 246 196C246 228 240 254 232 276H168C160 254 154 228 154 196C154 152 168 108 200 78Z";
  const fin = "M158 196C132 212 116 240 116 286L168 266Z";
  const mirrored = { scaleX: -1, pivotX: X };
  const [PX, PY] = [200, 172];
  const flame = (w, h, lean) => `M${-w} 0C${-w * 1.25} ${round(h * 0.42)} ${round(lean - w * 0.35)} ${round(h * 0.7)} ${lean} ${h}C${round(lean + w * 0.35)} ${round(h * 0.7)} ${w * 1.25} ${round(h * 0.42)} ${w} 0Z`;
  const flicker = (id, w, h) => track(id, "d", [0, flame(w, h, 0), SINE], [110, flame(w * 0.92, h * 1.16, 4), SINE], [230, flame(w * 1.04, h * 0.88, -3), SINE], [340, flame(w * 0.95, h * 1.08, -4), SINE], [460, flame(w, h, 0)]);
  const plume = {
    id: "plume", name: "Plume", width: 60, height: 100,
    nodes: [
      path("outer", flame(24, 78, 0), linear(0, 0, 0, 86, [0, GOLD], [0.45, "#ff8a2b"], [1, SIGNAL])),
      path("inner", flame(12, 42, 0), "#fff3cf"),
    ],
    timelines: [timeline("burn", 460, "loop", [flicker("outer", 24, 78), flicker("inner", 12, 42)])],
  };
  const sky = [[70, 92, 1], [330, 70, 0.8], [348, 206, 1.15], [54, 226, 0.7], [118, 42, 0.55], [292, 146, 0.5], [92, 314, 0.8], [322, 306, 0.6]];
  const stars = sky.map(([x, y, size], i) => instance(`star-${i + 1}`, "star", { x, y, scaleX: size, scaleY: size }, { timeOffsetMs: i * 610, speed: round(0.75 + (i % 4) * 0.18) }));
  const STREAKS = [[84, 130, 74], [128, 88, 52], [276, 72, 66], [318, 150, 84]];
  const streaks = STREAKS.map(([x, y, long], i) => line(`streak-${i + 1}`, `M${x} ${y}V${y + long}`, i % 2 ? GOLD : MINT, 4, { trimEnd: 0 }));
  const OFF = 460;
  // Longer, and never much wider than the nozzle.
  const burning = (size) => [track("thrust", "scaleX", [0, 0.86]), track("thrust", "scaleY", ...size)];

  save("rocket.rivlet.json", {
    name: "Rocket",
    artboard: { width: W, height: H, background: NIGHT },
    components: [plume, twinkle(PAPER)],
    nodes: [
      group("sky", stars, { pivotX: X, pivotY: 200 }, { opacity: 0 }),
      group("streaks", streaks),
      group("planet", [
        // Small enough that its light ends before the artboard does.
        circle("air", X, 588, 238, radial(X, 588, 238, [0.86, `${TEAL}aa`], [1, `${TEAL}00`])),
        circle("ground", X, 588, 206, TEAL),
        path("shore", "M112 440C116 420 140 412 158 419C178 427 184 408 206 412C230 416 226 440 226 440Z", "#0f6e68"),
        loop("horizon", X, 588, 205, { color: MINT, width: 3 }),
      ], { y: 90 }),
      group("rocket", [
        circle("glow", X, 306, 92, radial(X, 306, 92, [0, "#ff9a3dcc"], [0.4, "#ff6a2b55"], [1, "#ff512600"]), { transform: { pivotX: X, pivotY: 306 } }),
        group("thrust", [instance("plume", "plume")], { x: X, y: 288 }),
        path("fin-left", fin, SIGNAL),
        path("fin-right", fin, RUST, { transform: mirrored }),
        path("nozzle", "M178 272H222L228 292H172Z", "#2b3a38"),
        group("hull", [
          path("hull-lit", hull, PAPER),
          rect("hull-shade", 212, 60, 50, 230, 0, "#d3dbd4"),
          path("nose", "M140 60H260V124C224 136 176 136 140 124Z", SIGNAL),
          path("nose-shade", "M212 60H260V124C246 128.600 230 131.500 212 132.500Z", RUST),
          rect("belt", 140, 244, 120, 12, 0, GOLD),
        ], undefined, { clipPath: hull }),
        path("fin-middle", "M200 214C208 230 209 262 206 290H194C191 262 192 230 200 214Z", RUST),
        circle("porthole-frame", PX, PY, 27, INK),
        group("porthole", [
          circle("glass", PX, PY, 20, radial(PX, PY, 24, [0, "#2aa79b"], [1, PETROL])),
          rect("glint", PX - 5, PY - 34, 10, 68, 0, "#ffffff80", { transform: { x: -13, rotation: 28, pivotX: PX, pivotY: PY } }),
        ], undefined, { clipPath: { type: "circle", cx: PX, cy: PY, r: 20 } }),
      ], { pivotX: X, pivotY: 220 }),
    ],
    timelines: [
      // Not only out of sight: a hidden plume does not burn, so the page can rest.
      timeline("hidden", 1, "once", [track("rocket", "y", [0, OFF]), track("rocket", "opacity", [0, 0])]),
      timeline("enter", 1900, "once", [
        track("sky", "opacity", [0, 0, SINE], [700, 1]),
        track("planet", "y", [0, 90, OUT], [1100, 0]),
        track("rocket", "y", [120, OFF, spring(34, 7.4)], [1900, 0]),
        track("rocket", "rotation", [120, -9, spring(46, 6)], [1900, 0]),
        burning([[120, 1.6, SINE], [900, 1.35, SINE], [1700, 0.85]]),
        scale("glow", [120, 1.3, SINE], [1700, 0.9]),
        track("glint", "x", [1100, -34, IN_OUT], [1700, 34, "hold"], [1890, -13]),
        ...STREAKS.flatMap((_, i) => [track(`streak-${i + 1}`, "trimEnd", [180 + i * 70, 0, OUT], [520 + i * 70, 1]), track(`streak-${i + 1}`, "trimStart", [340 + i * 70, 0, OUT], [840 + i * 70, 1])]),
      ]),
      timeline("orbit", 5200, "loop", [
        track("sky", "opacity", [0, 1]), track("planet", "y", ...sway(5200, 0, 3)),
        track("rocket", "y", ...sway(5200, 0, -13)),
        track("rocket", "rotation", [0, 0, SINE], [1300, 2.6, SINE], [3900, -2.6, SINE], [5200, 0]),
        track("rocket", "x", [0, 0, SINE], [1300, 4, SINE], [3900, -4, SINE], [5200, 0]),
        burning([[0, 0.85, SINE], [1700, 0.98, SINE], [3500, 0.8, SINE], [5200, 0.85]]),
        scale("glow", ...sway(5200, 0.9, 1.05)),
        track("glint", "x", [2500, -13, IN_OUT], [3300, 34, "hold"], [3310, -34, OUT], [3900, -13]),
      ]),
      timeline("boost", 1500, "once", [
        track("sky", "opacity", [0, 1]), track("sky", "y", [160, 0, OUT], [520, 26, SINE], [1500, 0]),
        track("planet", "y", [0, 0, OUT], [160, -6, OUT], [560, 34, SINE], [1500, 0]),
        track("rocket", "y", [0, 0, OUT], [170, 20, OUT], [470, -44, spring(95, 9)], [1500, 0]),
        track("rocket", "scaleY", [0, 1, OUT], [170, 0.94, OUT], [380, 1.05, spring(200, 11)], [1300, 1]),
        track("rocket", "scaleX", [0, 1, OUT], [170, 1.05, OUT], [380, 0.965, spring(200, 11)], [1300, 1]),
        track("thrust", "scaleY", [0, 0.85, OUT], [160, 0.5, OUT], [340, 1.75, SINE], [760, 1.4, SINE], [1500, 0.85]),
        track("thrust", "scaleX", [0, 0.86, OUT], [160, 0.95, OUT], [340, 1, SINE], [1500, 0.86]),
        scale("glow", [0, 0.9, OUT], [160, 0.75, OUT], [340, 1.7, SINE], [1500, 0.9]),
        ...STREAKS.flatMap((_, i) => [track(`streak-${i + 1}`, "trimEnd", [180 + i * 50, 0, OUT], [440 + i * 50, 1]), track(`streak-${i + 1}`, "trimStart", [300 + i * 50, 0, OUT], [760 + i * 50, 1])]),
      ]),
    ],
    stateMachine: {
      inputs: [bool("Visible"), trigger("clickTrigger")],
      initialState: "hidden",
      states: states("hidden", "enter", "orbit", "boost"),
      transitions: [
        go("hidden", "enter", when("Visible", true), 0),
        go("enter", "orbit", [], 0, 1),
        go("orbit", "boost", fired("clickTrigger"), 110),
        // Eager clickers may go again once it is on its way down.
        go("boost", "boost", fired("clickTrigger"), 160, 0.5),
        go("boost", "orbit", [], 0, 1),
        go("*", "hidden", when("Visible", false), 320),
      ],
    },
  });
}

// ── 8. Bookmark: a ribbon that stretches, snaps and stays filled ──────────────────────────────────

{
  const [X, Y] = [160, 158];
  const pivot = { pivotX: X, pivotY: 66 };
  /** `drop` is how far the tails reach, `notch` how high the cut goes, and `waist` how narrow it is. */
  const ribbon = (drop, notch, waist = 0) => {
    const [l, r] = [102, 218];
    return `M${l + 18} 64H${r - 18}C${r - 8} 64 ${r} 72 ${r} 82C${r - waist} ${round(82 + (drop - 82) / 3)} ${r - waist} ${round(82 + ((drop - 82) * 2) / 3)} ${r} ${drop}L${X} ${notch}L${l} ${drop}C${l + waist} ${round(82 + ((drop - 82) * 2) / 3)} ${l + waist} ${round(82 + (drop - 82) / 3)} ${l} 82C${l} 72 ${l + 8} 64 ${l + 18} 64Z`;
  };
  const shape = { rest: ribbon(244, 204), eager: ribbon(258, 192, 6), pressed: ribbon(222, 208, -7), flung: ribbon(276, 186, 13), saved: ribbon(244, 208) };
  const press = toggle("saved", 320);
  const sparks = range(10, (i) => {
    const angle = i * 36 - 90 + 18;
    const [near, far] = i % 2 ? [112, 136] : [108, 146];
    return line(`spark-${i + 1}`, `M${xy([polar(X, Y, near, angle)])}L${xy([polar(X, Y, far, angle)])}`, [SIGNAL, GOLD, TEAL][i % 3], 8, { trimEnd: 0 });
  });
  const tick = "M133 138L152 157L188 119";
  const full = [track("ribbon", "fillColor", [0, SIGNAL]), track("ribbon", "strokeColor", [0, SIGNAL]), track("tick", "trimEnd", [0, 1]), press.on];

  save("bookmark.rivlet.json", {
    name: "Bookmark",
    artboard: { width: 320, height: 320 },
    nodes: [
      group("sparks", sparks),
      group("tag", [
        path("ribbon", shape.rest, PAPER, { stroke: { color: INK, width: 13, join: "round" } }),
        line("tick", tick, PAPER, 13, { trimEnd: 0 }),
      ], pivot),
      press.node,
    ],
    timelines: [
      timeline("hover", 700, "once", [
        track("ribbon", "d", [0, shape.rest, spring(260, 11)], [700, shape.eager]),
        track("tag", "y", [0, 0, spring(260, 13)], [700, -5]),
      ]),
      timeline("save", 1150, "once", [
        track("ribbon", "d", [0, shape.rest, OUT], [130, shape.pressed, OUT], [280, shape.flung, spring(300, 11)], [1150, shape.saved]),
        track("ribbon", "fillColor", [110, PAPER, OUT], [260, SIGNAL]), track("ribbon", "strokeColor", [110, INK, OUT], [260, SIGNAL]),
        track("tag", "y", [0, 0, OUT], [130, 9, OUT], [270, -13, spring(280, 12)], [1050, 0]),
        track("tag", "scaleX", [0, 1, OUT], [130, 1.07, OUT], [280, 0.94, spring(300, 11)], [1050, 1]),
        track("tick", "trimEnd", [300, 0, OUT], [620, 1]),
        ...sparks.flatMap(({ id }, i) => {
          const t = 220 + (i % 2) * 50;
          return [track(id, "trimEnd", [t, 0, OUT], [t + 260, 1]), track(id, "trimStart", [t + 130, 0, OUT], [t + 560, 1])];
        }),
        press.on,
      ]),
      timeline("saved", 1000, "once", [track("ribbon", "d", [0, shape.saved]), ...full]),
      timeline("saved-hover", 700, "once", [track("ribbon", "d", [0, shape.saved, spring(260, 11)], [700, ribbon(254, 200, 4)]), track("tag", "y", [0, 0, spring(260, 13)], [700, -4]), ...full]),
      timeline("release", 620, "once", [
        track("ribbon", "d", [0, shape.saved, OUT], [130, ribbon(230, 214, -4), spring(260, 13)], [620, shape.rest]),
        track("ribbon", "fillColor", [60, SIGNAL, OUT], [260, PAPER]), track("ribbon", "strokeColor", [60, SIGNAL, OUT], [260, INK]),
        track("tick", "trimStart", [0, 0, OUT], [240, 1]), track("tick", "trimEnd", [0, 1]),
      ]),
    ],
    stateMachine: {
      inputs: [bool("saved"), bool("isHovered")],
      initialState: "idle",
      states: [{ id: "idle" }, ...states("hover", "save", "saved", "saved-hover", "release")],
      transitions: [
        go("idle", "hover", when("isHovered", true), 60), go("hover", "idle", when("isHovered", false), 300),
        ...["idle", "hover"].map((from) => go(from, "save", when("saved", true), 90)),
        go("save", "idle", when("saved", false), 300),
        go("save", "saved", [], 0, 1),
        go("saved", "saved-hover", when("isHovered", true), 60), go("saved-hover", "saved", when("isHovered", false), 300),
        ...["saved", "saved-hover"].map((from) => go(from, "release", when("saved", false), 90)),
        go("release", "save", when("saved", true), 120),
        go("release", "idle", [], 0, 1),
      ],
      listeners: press.listeners,
    },
  });
}
