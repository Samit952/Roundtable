import { useQuery } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useState, type RefObject } from "react";
import { api } from "../api.ts";
import { keys } from "../useTableEvents.ts";

export function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState(() => (typeof window !== "undefined" ? window.matchMedia(query).matches : false));
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setMatch(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [query]);
  return match;
}

export const useReducedMotion = () => useMediaQuery("(prefers-reduced-motion: reduce)");

/** How big an element is now. A hidden one keeps the size it had. Null until it's on the page. */
export function useSize(ref: RefObject<HTMLElement | null>): { width: number; height: number } | null {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const look = () => {
      const [width, height] = [el.clientWidth, el.clientHeight];
      if (width > 0) setSize((was) => (was?.width === width && was.height === height ? was : { width, height }));
    };
    look();
    const watch = new ResizeObserver(look);
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref]);
  return size;
}

/** How wide an element is now. A hidden one keeps the width it had. Null until it's on the page. */
export function useWidth(ref: RefObject<HTMLElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const look = () => el.clientWidth > 0 && setWidth(el.clientWidth);
    look();
    const watch = new ResizeObserver(look);
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref]);
  return width;
}

/** True when focus is in a field, so single-key shortcuts don't fire while typing. */
export function isTyping(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

/** The usage numbers, and whether each AI can be used. Every part of the page shares one request. */
export const useUsage = () => useQuery({ queryKey: keys.usage, queryFn: api.usage }).data;

/** Draws the component again every so often, for texts like "3 min ago". */
export function useTicking(ms = 30_000): void {
  const [, again] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => again((n) => n + 1), ms);
    return () => clearInterval(timer);
  }, [ms]);
}
