import { describe, expect, it } from "vitest";
import { fieldsOf, inPlainText, makeUrl, missingIn, namesBefore, namesIn, spotAt, teachTask } from "./blocLang";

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

describe("skills, blocs and agents by name", () => {
  it("completes their names after run skill, use bloc and ask agent", () => {
    expect(spotAt("run skill find-an", 0)).toMatchObject({ kind: "part", part: "skill", typed: "find-an", from: 10 });
    expect(spotAt("  use bloc ", 0)).toMatchObject({ kind: "part", part: "bloc", typed: "" });
    expect(spotAt("  can find, ask agent wr", 0)).toMatchObject({ kind: "part", part: "agent", typed: "wr" });
    expect(spotAt('tell me "run skill x', 0)).toBeNull();
  });

  it("reads a missing skill from a run's error and links to Teach a task", () => {
    expect(missingIn("line 6: No skill called “find-anime” yet. Teach it…")).toEqual({ kind: "skill", name: "find-anime" });
    expect(missingIn("line 2: I don't know {x}")).toBeNull();
    expect(teachTask("find-anime", ["search"])).toBe("find anime (it gets: search)");
    expect(makeUrl("skill", "find-anime")).toBe("/app/teach?task=find%20anime");
    expect(makeUrl("agent", "writer")).toBe("/app/agents");
  });
});
