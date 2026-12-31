import { describe, expect, it } from "vitest";
import { secondPress } from "./second-press.ts";

function page() {
  const press = secondPress();
  const click = (control: { id: string; control?: { id: string } } | null, detail: number): boolean => {
    let took = true;
    press({ detail, target: { closest: () => control } as unknown as EventTarget, preventDefault: () => undefined, stopImmediatePropagation: () => (took = false) });
    return took;
  };
  return click;
}

describe("the second press of a double click", () => {
  it("counts on the control the first one was on", () => {
    const click = page();
    const zoom = { id: "" };
    expect([click(zoom, 1), click(zoom, 2), click(zoom, 3)]).toEqual([true, true, true]);
  });

  it("doesn't reach another control that took its place", () => {
    const click = page();
    expect(click({ id: "" }, 1)).toBe(true);
    expect(click({ id: "" }, 2)).toBe(false);
    expect(click({ id: "" }, 1)).toBe(true);
  });

  it("doesn't reach a control where there was none before", () => {
    const click = page();
    click(null, 1);
    expect(click({ id: "" }, 2)).toBe(false);
  });

  it("counts on a control that was drawn anew under the same id, and beside all controls", () => {
    const click = page();
    click({ id: "tour-next" }, 1);
    expect(click({ id: "tour-next" }, 2)).toBe(true);
    expect(click(null, 3)).toBe(true);
  });

  it("doesn't reach a control that got another id meanwhile", () => {
    const click = page();
    const button = { id: "limit-codex" };
    click(button, 1);
    button.id = "back-codex";
    expect(click(button, 2)).toBe(false);
  });

  it("takes a label and its box for one control", () => {
    const click = page();
    const box = { id: "" };
    const label = { id: "", control: box };
    // The browser passes a press on a label on to its box.
    expect([click(label, 1), click(box, 1), click(label, 2), click(box, 1)]).toEqual([true, true, true, true]);
  });

  it("leaves the keyboard alone", () => {
    const click = page();
    click({ id: "a" }, 1);
    expect(click({ id: "b" }, 0)).toBe(true);
  });
});
