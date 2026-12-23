import { describe, expect, it } from "vitest";
import { toolOf, toolOptions } from "./Search";

const helpers = [
  { tool: "weather", title: "Weather", words: ["weather", "météo", "طقس"], example: "weather Rabat" },
  { tool: "wikipedia", title: "Wikipedia", words: ["wikipedia", "wiki"], example: "wiki Casablanca" },
];

describe("tools in the search box", () => {
  it("knows the tool a search starts with", () => {
    expect(toolOf("weather Rabat", helpers)).toMatchObject({ word: "weather", rest: "Rabat" });
    expect(toolOf("wikipedia eiffel tower", helpers)).toMatchObject({ word: "wikipedia", rest: "eiffel tower" });
    expect(toolOf("طقس Rabat", helpers)?.helper.tool).toBe("weather");
    expect(toolOf("weatherproof", helpers)).toBeNull();
  });

  it("suggests tools as you type, without knowing their word", () => {
    expect(toolOptions("wea", helpers)).toMatchObject([{ word: "weather", rest: "" }]);
    expect(toolOptions("wi", helpers)).toMatchObject([{ word: "wikipedia" }]);
    expect(toolOptions("", helpers)).toHaveLength(2);
    expect(toolOptions("cheap flights", helpers)).toEqual([]);
    expect(toolOptions("weather Paris", helpers)).toMatchObject([{ rest: "Paris" }]);
  });
});
