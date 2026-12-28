"use client";

import { type ComponentPropsWithoutRef, forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { type RivletInfo, type RivletOptions, RivletPlayer } from "./player.js";

/** What a `ref` on `<Rivlet>` gives. Calls before the file has loaded wait for it. */
export type RivletHandle = {
  /** Fires a trigger. Answers whether the document has it, as the two below do. */
  fire(name: string): boolean;
  setBool(name: string, value: boolean): boolean;
  setNumber(name: string, value: number): boolean;
  play(): void;
  pause(): void;
  /** The state, its progress and the inputs. `null` until loaded. */
  readonly info: RivletInfo | null;
};

/**
 * Everything a player takes, and what a `<canvas>` takes: `className`, `style`, `aria-label`,
 * `onClick` and the rest. A new `src` or `data` starts the animation over, so keep an object in `data`
 * the same between renders, as an imported file is.
 */
export type RivletProps = Omit<RivletOptions, "canvas" | "hoverTarget"> & {
  /** A ref to an element, such as the card around this, that sets `isHovered` when it is hovered. */
  hoverTarget?: { readonly current: HTMLElement | null } | undefined;
} & Omit<ComponentPropsWithoutRef<"canvas">, keyof RivletOptions | "children" | "width" | "height">;

export const Rivlet = forwardRef<RivletHandle, RivletProps>(function Rivlet(props, ref) {
  const {
    src, data, fit, alignment, autoplay, autoInteract, hoverTarget, inputs, playWhenVisible, visibleInput, visibleDelay,
    visibleThreshold, reducedMotion, onLoad, onError, onStateChange, style, ...rest
  } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playerRef = useRef<RivletPlayer | null>(null);

  // Kept in a ref so that a new callback, layout or input does not start the animation over.
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || (src === undefined && data === undefined)) return;
    const { current: now } = latest;
    const player = new RivletPlayer({
      canvas, src, data, autoplay, autoInteract, playWhenVisible, visibleInput, visibleDelay, visibleThreshold, reducedMotion,
      fit: now.fit,
      alignment: now.alignment,
      inputs: now.inputs,
      hoverTarget: now.hoverTarget?.current,
      onLoad: (loaded) => latest.current.onLoad?.(loaded),
      onError: (error) => (latest.current.onError ?? console.error)(error),
      onStateChange: (state, self) => latest.current.onStateChange?.(state, self),
    });
    playerRef.current = player;
    return () => {
      playerRef.current = null;
      player.destroy();
    };
  }, [src, data, autoplay, autoInteract, playWhenVisible, visibleInput, visibleDelay, visibleThreshold, reducedMotion]);

  useEffect(() => {
    playerRef.current?.setLayout(fit, alignment);
  }, [fit, alignment]);

  // After every render: objects in props are often new, and refs change without a render of their
  // own. The player does nothing when the values are the same.
  useEffect(() => {
    playerRef.current?.setInputs(inputs);
    playerRef.current?.setHoverTarget(hoverTarget?.current);
  });

  useImperativeHandle(ref, () => ({
    fire: (name) => playerRef.current?.fire(name) ?? false,
    setBool: (name, value) => playerRef.current?.setBool(name, value) ?? false,
    setNumber: (name, value) => playerRef.current?.setNumber(name, value) ?? false,
    play: () => playerRef.current?.play(),
    pause: () => playerRef.current?.pause(),
    get info() {
      return playerRef.current?.info ?? null;
    },
  }), []);

  // With the document at hand, the canvas has its shape before the engine has loaded.
  const artboard = typeof data === "object" ? data.artboard : undefined;
  return (
    <canvas
      ref={canvasRef}
      width={artboard?.width}
      height={artboard?.height}
      style={artboard ? { aspectRatio: `${artboard.width} / ${artboard.height}`, ...style } : style}
      // Without a label it is decoration, as an image with an empty `alt` is.
      {...(rest["aria-label"] || rest["aria-labelledby"] ? { role: "img" } : { "aria-hidden": true })}
      {...rest}
    />
  );
});
