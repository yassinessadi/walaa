import { describe, expect, it } from "vitest";
import { blocRequest, emptyPlan, siteOf, whenCron } from "./plan";

describe("the Tell plan", () => {
  it("writes the same schedule as the server (walaa/ai/tell.py)", () => {
    expect(whenCron("every_day", "7:05", "")).toBe("5 7 * * *");
    expect(whenCron("weekdays", "", "")).toBe("0 9 * * 1-5");
    expect(whenCron("every_week", "18:00", "friday")).toBe("0 18 * * 5");
    expect(whenCron("every_week", "25:00", "someday")).toBe("0 9 * * 1");
    expect(whenCron("every_month", "08:00", "31")).toBe("0 8 1 * *");
    expect(whenCron("when_i_ask", "09:00", "")).toBeNull();
  });

  it("tells the bloc writer the plan as you changed it, and only the values you gave", () => {
    const plan = {
      ...emptyPlan("remind clients"),
      task: "Reminders",
      when: { choice: "every_week" as const, time: "09:30", day: "monday", cron: null },
      steps: ["Read the sheet", " "],
      asksFirst: ["Before each email"],
      missing: [
        { ask: "Which sheet?", example: "" },
        { ask: "From which address?", example: "" },
      ],
    };
    const text = blocRequest(plan, "every monday remind clients", ["my Invoices sheet", ""]);
    expect(text).toContain("It runs on its own: cron 30 9 * * 1");
    expect(text).toContain("- Read the sheet\n");
    expect(text).toContain("Ask me first:\n- Before each email");
    expect(text).toContain("Values:\n- Which sheet? my Invoices sheet");
    expect(text).not.toContain("From which address?");
  });

  it("takes a site name from what you paste", () => {
    expect(siteOf("https://Shop.Example.com/admin?x=1")).toBe("shop.example.com");
    expect(siteOf("not a site")).toBeNull();
  });
});
