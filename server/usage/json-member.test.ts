import { describe, expect, it } from "vitest";
import { memberText, setMember } from "./json-member.js";

const LINE = { json: { type: "command", command: 'say "}, {" # x' } };

describe("changing one member of a JSON file", () => {
  it("adds it and takes it out again without touching another character", () => {
    const files = [
      "{}",
      "{\n}\n",
      '{"a":1,"b":[1,{"c":"}"}]}',
      '{\n\t"a": "x, \\" }",\n\t"b": { "statusLine": 3 }\n}',
      '\uFEFF{\r\n    "a" : 1.50 ,\r\n    "b": null\r\n}\r\n\r\n',
    ];
    for (const text of files) {
      const on = setMember(text, "statusLine", LINE);
      const parsed = JSON.parse(on.replace(/^\uFEFF/, "")) as Record<string, unknown>;
      expect(parsed).toEqual({ ...(JSON.parse(text.replace(/^\uFEFF/, "")) as object), statusLine: LINE.json });
      expect(setMember(on, "statusLine", null)).toBe(text);
    }
  });

  it("writes a new value in the file's own style, and puts the old text back as it was", () => {
    const text = '{\r\n  "statusLine" : {"type": "command",   "command": "mine"},\r\n  "a": 1\r\n}';
    const old = memberText(text, "statusLine");
    expect(old).toBe('{"type": "command",   "command": "mine"}');
    const on = setMember(text, "statusLine", LINE);
    expect(on).toContain('"statusLine" : {\r\n    "type"');
    expect(on).toMatch(/\r\n {2}\},\r\n {2}"a": 1\r\n\}$/);
    expect(setMember(on, "statusLine", { text: old ?? "" })).toBe(text);
  });

  it("takes out the first, a middle or the last member", () => {
    const text = '{"x": 1, "y": [2, 3], "z": {}}';
    expect(setMember(text, "x", null)).toBe('{"y": [2, 3], "z": {}}');
    expect(setMember(text, "y", null)).toBe('{"x": 1, "z": {}}');
    expect(setMember(text, "z", null)).toBe('{"x": 1, "y": [2, 3]}');
    expect(setMember(text, "none", null)).toBe(text);
  });
});
