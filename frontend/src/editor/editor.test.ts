import { describe, expect, it } from "vitest";
import { NAME_RE, slug, type GraphEdge, type GraphNode } from "../api";
import { modelFromLine, modelToLine } from "./agentParts";
import { COL, ROW, autoLayout } from "./layout";
import { handlesOf } from "./steps";

const node = (id: string, kind = "tell"): GraphNode => ({ id, kind, note: [] });
const edge = (source: string, target: string, sourceHandle = "next"): GraphEdge => ({
  id: `${source}-${sourceHandle}-${target}`,
  source,
  sourceHandle,
  target,
});

describe("autoLayout", () => {
  it("puts the next step below and the steps inside to the right", () => {
    const nodes = [node("start", "start"), node("loop", "for each"), node("inside"), node("after")];
    const edges = [edge("start", "loop"), edge("loop", "inside", "body"), edge("loop", "after")];
    const at = autoLayout(nodes, edges);
    expect(at.start).toEqual({ x: 0, y: 0 });
    expect(at.loop).toEqual({ x: 0, y: ROW });
    expect(at.inside).toEqual({ x: COL, y: 2 * ROW });
    expect(at.after.x).toBe(0);
    expect(at.after.y).toBeGreaterThan(at.inside.y); // below what is inside
  });

  it("places steps that aren't joined yet, without looping forever", () => {
    const nodes = [node("start", "start"), node("a"), node("b"), node("fn", "define")];
    const edges = [edge("start", "a"), edge("a", "start"), edge("b", "b")];
    const at = autoLayout(nodes, edges);
    expect(Object.keys(at).sort()).toEqual(["a", "b", "fn", "start"]);
    expect(at.fn.x).toBe(0);
    expect(at.b.x).toBe(-COL);
  });
});

describe("agent models", () => {
  it("reads and writes the model line", () => {
    expect(modelFromLine("local qwen2.5:7b")).toEqual(["local", "qwen2.5:7b"]);
    expect(modelFromLine("ChatGPT")).toEqual(["openai", ""]);
    expect(modelFromLine("")).toBeNull();
    expect(modelFromLine(undefined)).toBeNull();
    expect(modelFromLine("someone")).toBeNull();
    expect(modelToLine(["openai", "gpt-x"])).toBe("chatgpt gpt-x");
    expect(modelToLine(["claude", ""])).toBe("claude");
    expect(modelToLine(null)).toBe("");
    for (const line of ["local qwen3.5:4b", "gemini", "claude some-model"]) {
      expect(modelToLine(modelFromLine(line))).toBe(line);
    }
  });
});

describe("names", () => {
  it("makes a file name from a title", () => {
    expect(slug("PS5 Deals!")).toBe("ps5-deals");
    expect(slug("  Café   prices ")).toBe("cafe-prices");
    expect(slug("x".repeat(80))).toHaveLength(50);
    expect(NAME_RE.test(slug("Price watch"))).toBe(true);
    expect(NAME_RE.test("-bad")).toBe(false);
  });
});

describe("handles", () => {
  it("gives blocks a 'do' arrow and plain steps only 'then'", () => {
    expect(handlesOf("tell")).toEqual(["next"]);
    expect(handlesOf("for each")).toContain("body");
    expect(handlesOf("else")).not.toContain("next");
  });
});
