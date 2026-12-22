import { describe, expect, it } from "vitest";
import { fieldsOf, inPlainText, namesBefore, namesIn, spotAt } from "./blocLang";

const BLOC = [
  'bloc "Price watch"', // 1
  'input city = "Rabat"', // 2
  'find "ps5 in {city}" -> offers', // 3
  "use tool youtube.search with q = city -> videos", // 4
  "for each v in videos.results:", // 5
  '  tell me "{v.title}"', // 6
  "set best = offers.cheapest", // 7
].join("\n");

describe("namesIn", () => {
  it("finds inputs, step results, loop names and set", () => {
    const names = Object.fromEntries(namesIn(BLOC).map((n) => [n.name, n]));
    expect(names.city.line).toBe(2);
    expect(names.offers.line).toBe(3);
    expect(names.videos.tool).toBe("youtube.search");
    expect(names.v.line).toBe(5);
    expect(names.best.line).toBe(7);
  });
});

describe("namesBefore", () => {
  it("only offers what is set above the line", () => {
    const at4 = namesBefore(BLOC, 4).map((n) => n.name);
    expect(at4).toContain("city");
    expect(at4).toContain("offers");
    expect(at4).not.toContain("videos");
    expect(at4).not.toContain("best");
    expect(at4).toContain("result"); // built in
  });
});

describe("fieldsOf", () => {
  it("knows the parts of a Find result and of its items", () => {
    expect(fieldsOf("offers", BLOC, 8)).toContain("cheapest");
    expect(fieldsOf("offers.cheapest", BLOC, 8)).toContain("price");
  });

  it("gives a loop name the parts of its list's items", () => {
    expect(fieldsOf("v", BLOC, 6)).toContain("title");
  });

  it("prefers what the name held in the last run", () => {
    const values = { offers: { kind: "object", fields: ["shop", "total"], preview: "{…}" } };
    expect(fieldsOf("offers", BLOC, 8, values)).toEqual(["shop", "total"]);
  });

  it("knows nothing about a name that isn't set yet", () => {
    expect(fieldsOf("best", BLOC, 3)).toEqual([]);
  });
});

describe("spotAt", () => {
  it("offers statements at the start of a line", () => {
    expect(spotAt("  te", 0)).toMatchObject({ kind: "statement", typed: "te" });
  });

  it("offers tools after use tool, and the tool's values after with", () => {
    expect(spotAt("use tool you", 10)).toMatchObject({ kind: "tool", from: 19, typed: "you" });
    expect(spotAt("use tool youtube.search with q = city, ma", 0)).toMatchObject({
      kind: "tool value",
      tool: "youtube.search",
      typed: "ma",
    });
  });

  it("offers parts after a dot and names inside {…}", () => {
    expect(spotAt('tell me "{v.ti', 0)).toMatchObject({ kind: "field", path: "v", typed: "ti" });
    expect(spotAt('tell me "{', 0)).toMatchObject({ kind: "name", typed: "" });
  });

  it("offers nothing in plain text", () => {
    expect(spotAt('tell me "hello wor', 0)).toBeNull();
    expect(inPlainText('tell me "a {b')).toBe(false);
    expect(inPlainText('tell me "a {b} c')).toBe(true);
  });
});
