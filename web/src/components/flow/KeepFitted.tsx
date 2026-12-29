// Fits the map again when its boxes or its frame change.
import { useEffect, useRef } from "react";
import { useReactFlow, type FitViewOptions, type Viewport } from "@xyflow/react";

type Size = { width: number; height: number };

/**
 * Does a new frame size call for a new fit? `was` is null the first time, when the map
 * fits itself. A frame gets lower and higher as the log under it grows, so that alone
 * leaves a map you moved as it is.
 */
export function needsFit(was: Size | null, now: Size, untouched: boolean): boolean {
  if (now.width === 0 || now.height === 0 || was === null) return false;
  if (was.width === 0 || was.height === 0 || was.width !== now.width) return true;
  return was.height !== now.height && untouched;
}

const same = (a: Viewport, b: Viewport) => Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.zoom - b.zoom) < 0.001;

/** `shape` says how the boxes lie; another one fits the map again too. Keep `options` the same object. */
export function KeepFitted({ shape, options }: { shape: string; options: FitViewOptions }) {
  const { fitView, getViewport } = useReactFlow();
  const frame = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    let was: Size | null = null;
    let fitted: Viewport | null = null;
    let next = 0;
    const fit = () => {
      cancelAnimationFrame(next);
      fitted = null;
      next = requestAnimationFrame(() => void Promise.resolve(fitView(options)).then(() => (fitted = getViewport())));
    };
    const watch = new ResizeObserver(() => {
      const now = { width: el.clientWidth, height: el.clientHeight };
      if (needsFit(was, now, fitted === null || same(fitted, getViewport()))) fit();
      was = now;
    });
    watch.observe(el);
    if (el.clientWidth > 0) fit();
    return () => {
      watch.disconnect();
      cancelAnimationFrame(next);
    };
  }, [shape, options, fitView, getViewport]);

  return <div ref={frame} className="pointer-events-none invisible absolute inset-0" aria-hidden="true" />;
}
