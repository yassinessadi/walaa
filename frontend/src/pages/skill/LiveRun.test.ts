import { describe, expect, it } from "vitest";
import { readLines } from "./LiveRun";

describe("readLines", () => {
  it("reads the step, the total and a question waiting for you", () => {
    const r = readLines([
      "◉ Walaa · Search YouTube · in your Chrome",
      "✓ 1/7 Open www.youtube.com",
      "✗ 2/7 Click “Search”: I couldn't find it on the page.",
      "🖐 2/7 I couldn't find it on the page: do it in the Chrome tab, then answer in Walaa.",
    ]);
    expect(r).toMatchObject({ step: 2, total: 7, done: 1, waiting: true, inChrome: true });
    expect(r.now).toBe("I couldn't find it on the page: do it in the Chrome tab, then answer in Walaa.");
  });

  it("is working, not waiting, after a done step", () => {
    const r = readLines(["◉ Walaa · Order", "✓ 3/5 Type “Sara” in “Name”"]);
    expect(r).toMatchObject({ step: 3, total: 5, done: 3, waiting: false, inChrome: false });
    expect(r.now).toBe("Type “Sara” in “Name”");
  });
});
