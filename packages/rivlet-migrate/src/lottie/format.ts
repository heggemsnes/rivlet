/** The parts of a Lottie file that the migrator reads. Everything may be missing in a file from the wild. */
export type Vector = number | readonly number[];
export type Tangent = { x: Vector; y: Vector };
export type LottieKey<T> = { t: number; s?: T; e?: T; h?: number; o?: Tangent; i?: Tangent; to?: readonly number[]; ti?: readonly number[] };
export type Prop<T = Vector> = { a?: number; k?: T | LottieKey<T>[]; /** An expression. */ x?: unknown; sid?: string };
export type Bezier = { c?: boolean; v: number[][]; i: number[][]; o: number[][] };
export type SplitPosition = { s: true; x: Prop; y: Prop };

export type LottieTransform = {
  a?: Prop;
  p?: Prop | SplitPosition;
  s?: Prop;
  r?: Prop;
  rz?: Prop;
  rx?: Prop;
  ry?: Prop;
  o?: Prop;
  sk?: Prop;
  sa?: Prop;
};

export type ShapeItem = LottieTransform & {
  ty: string;
  nm?: string;
  hd?: boolean;
  /** 3 for shapes that go the other way around; dashes for strokes. */
  d?: unknown;
  it?: ShapeItem[];
  ks?: Prop<Bezier>;
  // Polystars
  sy?: number;
  pt?: Prop;
  ir?: Prop;
  is?: Prop;
  or?: Prop;
  os?: Prop;
  // Paints. `r` is a number for the fill rule.
  c?: Prop;
  w?: Prop;
  lc?: number;
  lj?: number;
  t?: number;
  g?: { p: number; k: Prop };
  e?: Prop;
  h?: Prop;
  // Trims and merges
  m?: number;
  mm?: number;
  bm?: number;
};

export type Mask = { nm?: string; mode?: string; inv?: boolean; pt?: Prop<Bezier>; o?: Prop; x?: Prop; f?: Prop };

export type Layer = {
  ty: number;
  nm?: string;
  ind?: number;
  parent?: number;
  ip?: number;
  op?: number;
  st?: number;
  sr?: number;
  hd?: boolean;
  ddd?: number;
  ao?: number;
  bm?: number;
  ks?: LottieTransform;
  shapes?: ShapeItem[];
  refId?: string;
  w?: number;
  h?: number;
  tm?: Prop;
  sw?: number;
  sh?: number;
  sc?: string;
  masksProperties?: Mask[];
  tt?: number;
  td?: number;
  tp?: number;
  ef?: { nm?: string; mn?: string; ty?: number; en?: number }[];
  sy?: unknown[];
};

export type Asset = { id: string; nm?: string; layers?: Layer[]; w?: number; h?: number; fr?: number };
export type Marker = { cm?: string; tm?: number; dr?: number };

export type Lottie = {
  v?: string;
  nm?: string;
  w: number;
  h: number;
  fr: number;
  ip: number;
  op: number;
  ddd?: number;
  layers: Layer[];
  assets?: Asset[];
  markers?: Marker[];
  slots?: Record<string, { p?: Prop }>;
};

/** `w` of a layer is a number, but that of a stroke is a property. */
export const plain = (value: unknown): number | undefined => (typeof value === "number" ? value : undefined);

export function isLottie(value: unknown): value is Lottie {
  const v = value as Partial<Lottie> | null;
  return typeof v === "object" && v !== null && Array.isArray(v.layers) && [v.w, v.h, v.fr, v.ip, v.op].every((n) => typeof n === "number" && Number.isFinite(n));
}

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);

/** What is read without looking first. Of any other type, it is as if it were not there. */
const LISTS = new Set(["layers", "assets", "markers", "shapes", "it", "masksProperties", "ef"]);
const TEXTS = new Set(["nm", "mn", "id", "refId", "cm", "sc", "mode"]);
const NUMBERS = new Set(["ip", "op", "st", "sr", "ind", "parent", "tt", "td", "tp", "ddd", "ao", "bm", "sw", "sh", "dr", "lc", "lj", "mm", "m"]);
/** Plain numbers in one place and properties in another. */
const EITHER = new Set(["w", "h", "p", "tm"]);

/**
 * A copy of what can be read of a file, so that a damaged one gives a poorer drawing and not an
 * error. Properties, which can be objects too, are checked where they are read.
 */
export function cleaned<T>(value: T): T {
  const clean = (source: Fields): Fields =>
    Object.fromEntries(
      Object.entries(source).flatMap(([key, own]): [string, unknown][] => {
        if (LISTS.has(key)) return Array.isArray(own) ? [[key, own.filter(isFields).map(clean)]] : [];
        const number = typeof own === "number" && Math.abs(own) <= 1e9;
        const fits = TEXTS.has(key) ? typeof own === "string" : NUMBERS.has(key) ? number : EITHER.has(key) ? number || isFields(own) : typeof own !== "number" || number;
        return fits ? [[key, own]] : [];
      }),
    );
  return isFields(value) ? (clean(value) as T) : value;
}
