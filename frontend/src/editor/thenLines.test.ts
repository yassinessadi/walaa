import { describe, expect, it } from "vitest";
import { thenLines } from "./thenLines";

const n = (id: string, kind = "tell me") => ({ id, data: { kind } });
const e = (source: string, target: string, sourceHandle = "next") => ({ source, target, sourceHandle });

describe("thenLines", () => {
  it("joins the end of each branch to the step after the If or Try", () => {
    // start -> try (do: send -> append) (fails: oops -> tell) ; try -> done
    const nodes = [
      n("s", "start"),
      n("t", "try"),
      n("send", "use tool"),
      n("add", "use tool"),
      n("f", "if it fails"),
      n("say"),
      n("done"),
    ];
    const edges = [
      e("s", "t"),
      e("t", "send", "body"),
      e("send", "add"),
      e("t", "f", "fails"),
      e("f", "say", "body"),
      e("t", "done"),
    ];
    expect(thenLines(nodes, edges)).toEqual([
      { id: "then-add", source: "add", target: "done", kind: "then" },
      { id: "then-say", source: "say", target: "done", kind: "then" },
    ]);
  });

  it("sends the end of a loop back to the loop, and a Try inside it on to the next round", () => {
    // for each (do: try (do: send) (fails: say)) ; loop -> total   — like the COD confirmation
    const nodes = [n("loop", "for each"), n("t", "try"), n("send", "use tool"), n("f", "if it fails"), n("say"), n("total")];
    const edges = [
      e("loop", "t", "body"),
      e("t", "send", "body"),
      e("t", "f", "fails"),
      e("f", "say", "body"),
      e("loop", "total"),
    ];
    expect(thenLines(nodes, edges)).toEqual([
      { id: "then-t", source: "t", target: "loop", kind: "repeat" },
      { id: "then-send", source: "send", target: "loop", kind: "repeat" },
      { id: "then-say", source: "say", target: "loop", kind: "repeat" },
    ]);
  });

  it("draws nothing at the end of the bloc, in a step you made, or where an arrow already is", () => {
    const nodes = [n("s", "start"), n("a"), n("d", "define"), n("x")];
    const edges = [e("s", "a"), e("d", "x", "body")];
    expect(thenLines(nodes, edges)).toEqual([]);
  });

  it("goes up as many levels as it needs", () => {
    // if (do: if (do: a)) else (do: b) ; if -> end
    const nodes = [n("i", "if"), n("j", "if"), n("a"), n("el", "else"), n("b"), n("end")];
    const edges = [e("i", "j", "body"), e("j", "a", "body"), e("i", "el", "else"), e("el", "b", "body"), e("i", "end")];
    const got = Object.fromEntries(thenLines(nodes, edges).map((l) => [l.source, l.target]));
    expect(got).toEqual({ j: "end", a: "end", b: "end" });
  });

  it("draws nothing after a step that ends the run", () => {
    const nodes = [n("i", "if"), n("stop", "stop"), n("el", "else"), n("ret", "return"), n("end")];
    const edges = [e("i", "stop", "body"), e("i", "el", "else"), e("el", "ret", "body"), e("i", "end")];
    expect(thenLines(nodes, edges)).toEqual([]);
  });
});
