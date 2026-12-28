/**
 * Transforms. Lottie has T(p)·R·K·S·T(-a), where K skews along an axis. A node has the same with a
 * fixed pivot for `a` and K along x, so an anchor that moves or an axis that leans takes more groups.
 */
import { compose, IDENTITY, type Matrix, times, translation } from "../geometry.js";
import { type Channel, varies } from "../keyframes.js";
import type { LottieTransform } from "./format.js";
import { FINE, initial, mapped, type Part, type Scene } from "./scene.js";

export type Moves = {
  /** x and y of the position, x and y of the anchor, rotation (degrees), and the two scales. */
  channels: readonly [Channel, Channel, Channel, Channel, Channel, Channel, Channel];
  /** Degrees. These cannot be animated. */
  skew: number;
  axis: number;
};

export function readMoves(scene: Scene, ks: LottieTransform | undefined, path: string): Moves {
  const [x, y] = scene.position(ks?.p, `${path}.p`);
  const [ax, ay] = scene.position(ks?.a, `${path}.a`);
  const rotation = scene.number(ks?.r ?? ks?.rz, 0, `${path}.r`, FINE.rotation);
  const [sx, sy] = scene.numbers(ks?.s, [100, 100], `${path}.s`, FINE.scale * 100).map((c) => mapped(c, (v) => v / 100)) as [Channel, Channel];
  const [skew, axis] = [scene.number(ks?.sk, 0, `${path}.sk`), scene.number(ks?.sa, 0, `${path}.sa`)];
  if (varies(skew) || (initial(skew) !== 0 && varies(axis))) scene.report.warn("lottie-animated-skew", "Skew cannot be animated; it stays as at the start.", `${path}.sk`);
  return { channels: [x, y, ax, ay, rotation, sx, sy], skew: initial(skew), axis: initial(axis) };
}

export const isStill = ({ channels }: Moves): boolean => !channels.some(varies);

export function matrixOf({ skew, axis }: Moves, values: readonly number[]): Matrix {
  const [x, y, ax, ay, rotation, sx, sy] = values as [number, number, number, number, number, number, number];
  const turn = (degrees: number): Matrix => compose(0, 0, (degrees * Math.PI) / 180, 1, 1);
  const lean: Matrix = skew === 0 ? IDENTITY : times(turn(-axis), times([1, 0, Math.tan((-skew * Math.PI) / 180), 1, 0, 0], turn(axis)));
  return times(times(translation(x, y), times(turn(rotation), lean)), [sx, 0, 0, sy, -ax * sx, -ay * sy]);
}
export const matrixAtStart = (moves: Moves): Matrix => matrixOf(moves, moves.channels.map(initial));

/** The groups that make the transform, the outermost first. */
export function placements(scene: Scene, moves: Moves): Part[] {
  const [x, y, ax, ay, rotation, scaleX, scaleY] = moves.channels;
  const [anchorX, anchorY] = [initial(ax), initial(ay)];
  const anchorMoves = varies(ax) || varies(ay);
  const back = scene.part({ x: mapped(ax, (v) => -v), y: mapped(ay, (v) => -v) });
  const less = (by: number) => (v: number): number => v - by;
  if (moves.skew !== 0 && moves.axis % 180 !== 0) {
    const lean = scene.part({ x, y, rotation: mapped(rotation, less(moves.axis)) }, { skewX: -moves.skew });
    const inner = { rotation: moves.axis, ...(!anchorMoves && { x: -anchorX, y: -anchorY, pivotX: anchorX, pivotY: anchorY }) };
    return [lean, scene.part({ scaleX, scaleY }, inner), ...(anchorMoves ? [back] : [])];
  }
  const skew = moves.skew !== 0 && { skewX: -moves.skew };
  if (anchorMoves) {
    const turns = skew || [rotation, scaleX, scaleY].some(varies) || initial(rotation) !== 0 || initial(scaleX) !== 1 || initial(scaleY) !== 1;
    if (turns) return [scene.part({ x, y, rotation, scaleX, scaleY }, { ...skew }), back];
    const shift = (p: Channel, a: Channel): Channel => scene.fuse([p, a], ([to], [from]) => [to! - from!], { tolerance: scene.tolerance / 2 });
    return [scene.part({ x: shift(x, ax), y: shift(y, ay) })];
  }
  return [scene.part({ x: mapped(x, less(anchorX)), y: mapped(y, less(anchorY)), rotation, scaleX, scaleY }, { pivotX: anchorX, pivotY: anchorY, ...skew })];
}

/** Far enough from zero to divide by. What is this small is not seen. */
export const away = (scale: number): number => (Math.abs(scale) < 0.002 ? (scale < 0 ? -0.002 : 0.002) : scale);

/** The groups that take the transform back again, the outermost first. */
export function inverses(scene: Scene, moves: Moves): Part[] {
  const [x, y, ax, ay, rotation, scaleX, scaleY] = moves.channels;
  const over = (scale: Channel): Channel => scene.fuse([scale], ([v]) => [1 / away(v!)], { tolerance: FINE.scale });
  const negative = (channel: Channel): Channel => mapped(channel, (v) => -v);
  const lean = moves.skew === 0 ? [] : [scene.part({}, { rotation: -moves.axis, skewX: moves.skew }), scene.part({}, { rotation: moves.axis })];
  return [scene.part({ x: ax, y: ay, scaleX: over(scaleX), scaleY: over(scaleY) }), ...lean, scene.part({ rotation: negative(rotation) }), scene.part({ x: negative(x), y: negative(y) })];
}
