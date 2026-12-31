import { expect, it } from "vitest";
import { powerStatus } from "./PowerSettings.tsx";

it("says when nothing holds the computer awake", () => {
  const on = { keepAwake: true, active: false, supported: true };
  expect(powerStatus(on)).toMatch(/^On\. Holds the computer awake only while/);
  expect(powerStatus({ ...on, failed: true })).toMatch(/^On, but it isn't working/);
  expect(powerStatus({ ...on, keepAwake: false, failed: true })).toMatch(/^Off/);
});
