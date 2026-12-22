import { describe, expect, it } from "vitest";
import type { TraceEvent } from "../api";
import { took, traceGraph } from "./traceLayout";

const step = (name: string, ms = 0): TraceEvent => ({ type: "step", step: name, ms });
const agent = (name: string, depth: number): TraceEvent => ({ type: "agent", agent: name, depth, ms: 0 });
const turn = (name: string, depth: number, n: number, action = "search"): TraceEvent => ({
  type: "turn",
  agent: name,
  depth,
  turn: n,
  action,
  ms: 0,
});

describe("traceGraph", () => {
  it("links the bloc's steps in order, down the first lane", () => {
    const { points, links } = traceGraph([step("ask"), step("find"), step("tell")]);
    expect(points.map((p) => p.lane)).toEqual([0, 0, 0]);
    expect(links.map((l) => `${l.source}>${l.target}:${l.kind}`)).toEqual(["e0>e1:next", "e1>e2:next"]);
    expect(points[1].y).toBeGreaterThan(points[0].y);
  });

  it("puts an agent in its own lane, its turns in a row, and a sub-agent one lane further", () => {
    const { points, links } = traceGraph([
      step("agent"), // e0
      agent("Planner", 0), // e1
      turn("Planner", 0, 1, "ask agent researcher"), // e2
      agent("Researcher", 1), // e3
      turn("Researcher", 1, 1), // e4
      turn("Researcher", 1, 2, "finish"), // e5
      turn("Planner", 0, 2, "finish"), // e6
      step("tell"), // e7
    ]);
    expect(points.map((p) => p.lane)).toEqual([0, 1, 1, 2, 2, 2, 1, 0]);
    const l = links.map((x) => `${x.source}>${x.target}:${x.kind}`);
    expect(l).toEqual([
      "e0>e1:asks", // the step starts the agent
      "e1>e2:next",
      "e2>e3:asks", // the planner's turn asks the researcher
      "e3>e4:next",
      "e4>e5:next",
      "e2>e6:next", // the planner goes on from its own last turn
      "e0>e7:next",
    ]);
  });

  it("starts a second agent from the latest step, not from an older agent", () => {
    const { links } = traceGraph([step("agent"), agent("A", 0), turn("A", 0, 1, "finish"), step("agent"), agent("B", 0)]);
    expect(links.find((x) => x.target === "e4")?.source).toBe("e3");
  });

  it("says how long things took", () => {
    expect(took(450)).toBe("450 ms");
    expect(took(1234)).toBe("1.2 s");
    expect(took(61000)).toBe("1 min 1 s");
  });
});
