import { expect, it } from "vitest";
import { holdsMarkers } from "./conflict-files.js";

it("knows the lines a conflict leaves behind in every style git has, with either line ending", () => {
  const sides = ["one\nMINE", "one\nTHEIRS"];
  for (const left of ["one\nMINE\n||||||| 9df8899\ntwo\nTHEIRS", "one\r\nMINE\r\n=======\r\nTHEIRS", "MINE\n=======\nTHEIRS", ">>>>>>> origin/main\r\nx"]) expect(holdsMarkers(left, sides), left).toBe(true);
  expect(holdsMarkers("one\r\nMINE\r\nTHEIRS\r\n", sides)).toBe(false);
});
