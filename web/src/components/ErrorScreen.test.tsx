import { QueryClient } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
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

  it("asks the server for everything again on another try", () => {
    const screen = new ErrorScreen({ children: "the page" });
    screen.context = new QueryClient();
    screen.context.setQueryData(["tasks", 1], [{ id: 1 }]);
    screen.state = ErrorScreen.getDerivedStateFromError(new Error("no such AI"));
    screen.setState = vi.fn();
    screen["again"]();
    expect(screen.context.getQueryData(["tasks", 1])).toBeUndefined();
    expect(screen.setState).toHaveBeenCalledWith({ error: null });
  });
});
