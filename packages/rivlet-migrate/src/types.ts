import type { RivletDocument } from "rivlet-web";

export type { RivletDocument };

export type MigrationWarning = {
  /** Stable and machine-readable, such as `lottie-expression`. */
  code: string;
  message: string;
  /** Where in the source it was, such as `layers "Hand" > ks.r`. */
  path?: string;
};

export type SourceFormat = "lottie" | "dotlottie" | "rive";

export type MigrationResult = {
  document: RivletDocument;
  sourceFormat: SourceFormat;
  warnings: MigrationWarning[];
  /** Nodes and timelines include those inside components. */
  stats: { nodes: number; timelines: number; components: number; states: number; inputs: number };
};

export type MigrateOptions = {
  /** Name of the document. The source's own name is used when left out. */
  name?: string;
  /**
   * Lottie: gives an animation without a state machine one that the page drives. `hover` plays while
   * `isHovered` is true, `click` plays once for each `clickTrigger`, and `scroll` plays once when
   * `Visible` becomes true.
   */
  interactive?: "hover" | "click" | "scroll";
  /** Lottie: whether the timeline loops. Defaults to true, but to false for `click` and `scroll`. */
  loop?: boolean;
  /** dotLottie: which animation to use. Defaults to the one the manifest starts with. */
  animation?: string;
  /** Rive: name or place of the artboard. Defaults to the first. */
  artboard?: string | number;
  /** Rive: name of the state machine. Defaults to the one the artboard starts with. */
  stateMachine?: string;
};

// What the migrators write. Stricter than `RivletDocument`, which has to take any JSON import.

export type Ease = "linear" | "hold" | { cubicBezier: [number, number, number, number] };
export type Stop = { offset: number; color: string };
export type Gradient =
  | { type: "linearGradient"; x1: number; y1: number; x2: number; y2: number; stops: Stop[] }
  | { type: "radialGradient"; cx: number; cy: number; r: number; fx?: number; fy?: number; stops: Stop[] };
export type FillRule = "nonzero" | "evenodd";
export type Stroke = {
  color?: string;
  gradient?: Gradient;
  width: number;
  cap?: "round" | "square";
  join?: "round" | "bevel";
  trimStart?: number;
  trimEnd?: number;
  trimOffset?: number;
};
export type Transform = {
  x?: number;
  y?: number;
  rotation?: number;
  skewX?: number;
  scaleX?: number;
  scaleY?: number;
  pivotX?: number;
  pivotY?: number;
};
export type Shape =
  | { type: "group" }
  | { type: "path"; d: string }
  | { type: "rect"; x: number; y: number; w: number; h: number; rx?: number }
  | { type: "circle"; cx: number; cy: number; r: number }
  | { type: "ellipse"; cx: number; cy: number; rx: number; ry: number }
  | { type: "instance"; componentId: string; timelineId?: string; timeOffsetMs?: number; speed?: number };
export type ClipPath = string | { type: "path"; d: string; fillRule: FillRule };
export type Node = Shape & {
  id: string;
  name?: string;
  visible?: boolean;
  opacity?: number;
  transform?: Transform;
  fill?: string | Gradient;
  fillRule?: FillRule;
  stroke?: Stroke;
  clipPath?: ClipPath;
  children?: Node[];
};
export type Property =
  | "x" | "y" | "rotation" | "scaleX" | "scaleY" | "opacity" | "fillColor" | "strokeColor" | "strokeWidth"
  | "trimStart" | "trimEnd" | "trimOffset" | "d";
export type Keyframe = { t: number; value: number | string; ease?: Ease };
export type Track = { nodeId: string; property: Property; keyframes: Keyframe[] };
export type Loop = "once" | "loop" | "pingpong";
export type Timeline = { id: string; name?: string; durationMs: number; loop: Loop; tracks: Track[] };
export type Component = { id: string; name?: string; width: number; height: number; nodes: Node[]; timelines: Timeline[] };
export type Input = { name: string; type: "bool" | "number" | "trigger"; default?: boolean | number };
export type State = { id: string; name?: string; timelineId?: string; speed?: number };
export type Condition = {
  input: string;
  op: "eq" | "neq" | "gt" | "lt" | "gte" | "lte" | "triggered";
  value?: boolean | number;
};
export type Transition = { from: string; to: string; conditions?: Condition[]; blendMs?: number; exitTime?: number };
export type Action =
  | { setBool: { input: string; value: boolean } }
  | { setNumber: { input: string; value: number } }
  | { fireTrigger: { input: string } };
export type Listener = {
  targetNodeId?: string;
  event: "pointerEnter" | "pointerLeave" | "pointerDown" | "pointerUp";
  action: Action;
};
export type StateMachine = {
  inputs: Input[];
  initialState: string;
  states: State[];
  transitions: Transition[];
  listeners: Listener[];
};
export type Document = {
  version: 1;
  name: string;
  artboard: { width: number; height: number; background?: string };
  components?: Component[];
  nodes: Node[];
  timelines: Timeline[];
  stateMachine?: StateMachine;
};
