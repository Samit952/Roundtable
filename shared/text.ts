// Cutting text short.

/** The first `max` characters, never half an emoji at the end. */
export function cutTo(text: string, max: number): string {
  return text.length > max ? text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "") : text;
}

/** Text that is at most `max` characters long, with "…" when some was left out. */
export function clip(text: string, max: number): string {
  return text.length > max ? `${cutTo(text, max - 1).trimEnd()}…` : text;
}
