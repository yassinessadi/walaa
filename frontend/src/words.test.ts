import { describe, expect, it } from "vitest";
import { cronOf, cronText, plural, when } from "./words";

describe("words", () => {
  it("counts", () => {
    expect(plural(1, "step")).toBe("1 step");
    expect(plural(3, "step")).toBe("3 steps");
  });
  it("says when", () => {
    const now = Date.parse("2026-12-21T12:00:00Z");
    expect(when("2026-12-21T11:59:30Z", now)).toBe("just now");
    expect(when("2026-12-21T11:55:00Z", now)).toBe("5 mins ago");
    expect(when("2026-12-21T14:00:00Z", now)).toBe("in 2 hours");
    expect(when(null, now)).toBe("");
  });
  it("reads and writes schedules", () => {
    expect(cronText("0 9 * * 1-5")).toBe("weekdays 09:00");
    expect(cronText("30 7 * * *")).toBe("every day 07:30");
    expect(cronText("0 9 * * 1")).toBe("Mondays 09:00");
    expect(cronText("0 9 1 * *")).toBe("day 1 of each month 09:00");
    expect(cronText("*/5 * * * *")).toBe("*/5 * * * *");
    expect(cronOf("09:30", "1-5")).toBe("30 9 * * 1-5");
    expect(cronText(cronOf("18:05", "*"))).toBe("every day 18:05");
  });
});
