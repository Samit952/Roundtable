import { describe, expect, it } from "vitest";
import { whenText } from "./when.js";

describe("whenText", () => {
  const now = new Date(2027, 0, 4, 19, 30);
  const at = (day: number, hour = 19, minute = 29) => whenText(new Date(2027, 0, day, hour, minute).toISOString(), now);

  it("names the day unless it is today, and the date once the weekday could mean another week", () => {
    expect(at(4, 23)).toBe("11:29 PM");
    expect(at(5, 0, 5)).toBe("Tue 12:05 AM");
    expect(at(9)).toBe("Sat 7:29 PM");
    expect(at(10)).toBe("Sun, Jan 10, 7:29 PM");
    expect(at(11)).toBe("Mon, Jan 11, 7:29 PM");
  });
});
