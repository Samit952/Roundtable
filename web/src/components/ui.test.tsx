import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TooLong, backdropPress } from "./ui.tsx";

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
