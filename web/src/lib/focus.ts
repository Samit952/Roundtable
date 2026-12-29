// Moving the keyboard's focus.

/** Where an arrow key, Home or End goes in a list of `count` things, seen from `at` (-1: none of them). Null for other keys. */
export function moveIn(key: string, at: number, count: number, wrap: boolean): number | null {
  if (count === 0) return null;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  const by = key === "ArrowDown" || key === "ArrowRight" ? 1 : key === "ArrowUp" || key === "ArrowLeft" ? -1 : 0;
  if (by === 0) return null;
  if (at < 0) return by > 0 ? 0 : count - 1;
  return wrap ? (at + by + count) % count : Math.max(0, Math.min(count - 1, at + by));
}

/** When the control you just used is gone, goes on at this one. It never takes the focus from somewhere you went yourself. */
export function focusNext(selector: string): void {
  requestAnimationFrame(() => {
    if (document.activeElement === null || document.activeElement === document.body) document.querySelector<HTMLElement>(selector)?.focus();
  });
}
