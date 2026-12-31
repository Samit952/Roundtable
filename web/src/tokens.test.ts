import { describe, expect, it } from "vitest";
import css from "./tokens.css?raw";

const block = (start: string) => css.slice(css.indexOf(start), css.indexOf("\n}", css.indexOf(start)));
const read = (part: string) => Object.fromEntries([...part.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1]!, m[2]!]));
const text = { dark: block(":root {"), light: block(':root[data-theme="light"]') };
const seats = ["claude", "codex", "agy", "agy-app", "gemini-app", "chatgpt", "chair"].map((s) => `seat-${s}`);
const own = read(text.dark);
// In the dark theme a seat's name has the seat's own colour.
const dark = { ...Object.fromEntries(seats.map((s) => [`${s}-text`, own[s]!])), ...own };
const colours = { dark, light: { ...dark, ...read(text.light) } };

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
/** `color` at this strength over a background, as color-mix(... , transparent) draws it. */
const tint = (color: string, part: number, on: Rgb): Rgb => rgb(color).map((c, i) => c * part + on[i]! * (1 - part)) as Rgb;
const light = (c: Rgb) => {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG contrast; 4.5 is the least for small text. */
const contrast = (a: Rgb, b: Rgb) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);

describe.each(["dark", "light"] as const)("the colours of the %s theme", (theme) => {
  const t = colours[theme];
  const source = text[theme];
  const grounds = ["bg", "surface", "raised"].map((k) => [k, rgb(t[k]!)] as const);

  it.each(["ink", "ink-2", "ink-3", "good", "attention", "danger", ...seats.map((s) => `${s}-text`)])("%s can be read as small text", (name) => {
    for (const [ground, on] of grounds) expect(contrast(rgb(t[name]!), on), ground).toBeGreaterThanOrEqual(4.5);
  });

  it.each(seats)("the name of %s can be read on its own badge", (name) => {
    for (const [ground, on] of grounds) expect(contrast(rgb(t[`${name}-text`]!), tint(t[name]!, 0.13, on)), ground).toBeGreaterThanOrEqual(4.5);
  });

  it.each(["good", "danger", "attention"])("%s can be read on a card of its own colour", (name) => {
    const soft = new RegExp(`--${name}-soft: color-mix\\(in oklab, (#[0-9a-f]{6}) (\\d+)%`).exec(source)!;
    expect(contrast(rgb(t[name]!), tint(soft[1]!, Number(soft[2]) / 100, rgb(t.bg!)))).toBeGreaterThanOrEqual(4.5);
  });

  it("the quiet grey can be read in a sunken row of choices", () => {
    expect(contrast(rgb(t["ink-3"]!), rgb(t.sunken!))).toBeGreaterThanOrEqual(4.5);
  });
});
