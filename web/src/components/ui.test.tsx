import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Meter, SeatBadge, TooLong, backdropPress } from "./ui.tsx";

describe("a usage meter", () => {
  it("shows 100% only when nothing is left", () => {
    const shown = (pct: number) => /(\d+)%<\/span>/.exec(renderToStaticMarkup(<Meter label="Weekly" pct={pct} />))?.[1];
    expect([99.6, 100, 89.6, 0.4].map(shown)).toEqual(["99", "100", "89", "0"]);
  });
});

describe("a click beside a dialog", () => {
  const dialog = {}, inside = {};
  const press = (down: object, up: object) => {
    const h = backdropPress();
    h.down({ target: down, currentTarget: dialog });
    h.up({ target: up, currentTarget: dialog });
    // The browser reports the click on what holds both ends: the dialog itself.
    return h.click({ target: down === up ? down : dialog, currentTarget: dialog });
  };

  it("closes it", () => {
    expect(press(dialog, dialog)).toBe(true);
    expect(press(inside, inside)).toBe(false);
  });

  it("doesn't when the press began or ended inside, like selecting text", () => {
    expect(press(inside, dialog)).toBe(false);
    expect(press(dialog, inside)).toBe(false);
  });
});

describe("a text over the limit", () => {
  it("says how many characters are too many", () => {
    expect(renderToStaticMarkup(<TooLong text={"x".repeat(2100)} max={2000} />)).toContain("100 characters too many. 2,000 is the most.");
    expect(renderToStaticMarkup(<TooLong text={"x".repeat(2000)} max={2000} />)).toBe("");
  });
});

describe("a usage bar", () => {
  const bar = (pct: number, alertAt: number | null) => renderToStaticMarkup(<Meter label="Weekly" pct={pct} alertAt={alertAt} stopAt={90} />);

  it("has its mark and its amber at the alert level, and neither without one", () => {
    expect(bar(80, 75)).toContain("left:75%");
    expect(bar(80, 75)).toContain("var(--attention)");
    expect(bar(80, null)).not.toMatch(/left:|var\(--attention\)/);
    expect(bar(95, null)).toContain("var(--danger)");
  });
});

describe("the badge of a task without a seat", () => {
  it("names the Chair only when the Chair will pick", () => {
    expect(renderToStaticMarkup(<SeatBadge seat={null} chairPicks />)).toContain("Chair picks");
    expect(renderToStaticMarkup(<SeatBadge seat={null} />)).toContain("No seat yet");
  });
});
