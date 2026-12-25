import { describe, expect, it } from "vitest";
import { grouped, show } from "./Outputs";

const o = (label: string, detail = "") => ({ kind: "sheet", label, link: `/sheets/${label}`, detail });

describe("where a run's outputs went", () => {
  it("shows a place once, however many times a loop wrote there", () => {
    const got = grouped([o("prices", "1 rows"), o("notes"), o("prices", "50 rows")]);
    expect(got.map((g) => [g.label, g.times, g.detail])).toEqual([
      ["notes", 1, ""],
      ["prices", 2, "50 rows"],
    ]);
  });

  it("keeps a cell short: words joined, a record by its size", () => {
    expect(show(["cat", "sofa"])).toBe("cat, sofa");
    expect(show([{ a: 1 }, { a: 2 }])).toBe("2 items");
    expect(show({ a: 1, b: 2 })).toBe("2 fields");
    expect(show(null)).toBe("");
    expect(show("مرحبا")).toBe("مرحبا");
  });
});
