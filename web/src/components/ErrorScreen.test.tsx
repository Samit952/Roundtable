import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ErrorScreen } from "./ErrorScreen.tsx";

describe("a page that can't be drawn", () => {
  it("says so and offers the way back", () => {
    const screen = new ErrorScreen({ children: "the page" });
    expect(screen.render()).toBe("the page");
    screen.state = ErrorScreen.getDerivedStateFromError(new Error("no such AI"));
    const html = renderToStaticMarkup(<>{screen.render()}</>);
    expect(html).toContain("no such AI");
    expect(html).toContain("Try again");
    expect(html).toContain("Back to the table");
  });
});
