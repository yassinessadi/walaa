import { describe, expect, it } from "vitest";
import { inputsIn, parseInput, sameAsInput, writeInput } from "./inputSpec";

describe("a bloc input in the editor", () => {
  it("reads every way of writing it, and writes it back the same", () => {
    for (const raw of [
      ': yes/no = no about "Keep the answer"',
      ': folder = "si"',
      ': one of "no", "list", "note"',
      '"list" one of "no", "list" about "Where"',
      ": number = 5",
      ': model about "Which AI"',
      '"hello"',
      "3",
    ])
      expect(writeInput(parseInput(raw))).toBe(raw);
  });

  it("splits its parts", () => {
    expect(parseInput(': yes/no = no about "Keep it"')).toEqual({ kind: "yes/no", start: "no", words: [], about: "Keep it" });
    expect(parseInput('"no" one of "no", "a, b"').words).toEqual(["no", "a, b"]);
    expect(parseInput(': folder = "si"').start).toBe("si");
    expect(parseInput('"si"').start).toBe('"si"'); // an input with no kind stays as written
  });
});

describe("inputs in a bloc", () => {
  const code = 'bloc "t"\ninput folder: folder = "si/ff"\ninput name = "cat"\nreturn 1\n';
  it("reads each input's kind and start", () => {
    const m = inputsIn(code);
    expect(m.get("folder")?.kind).toBe("folder");
    expect(m.get("name")?.start).toBe('"cat"');
  });
  it("sees a fixed value that repeats an input", () => {
    expect(sameAsInput('"si/ff"', inputsIn(code))).toBe("folder");
    expect(sameAsInput("folder", inputsIn(code))).toBeNull();
    expect(sameAsInput('"other"', inputsIn(code))).toBeNull();
  });
});
