// The Tell plan as you change it: when it runs (the same cron the server writes) and what the
// bloc writer is told for the "No recording needed" route.
import type { TellPlan, WhenChoice } from "../../api";

export const WHEN_CHOICES: [WhenChoice, string][] = [
  ["when_i_ask", "When I ask"],
  ["every_day", "Every day"],
  ["weekdays", "Weekdays"],
  ["every_week", "Every week"],
  ["every_month", "Every month"],
];

export const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const DOW: Record<string, number> = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };

/** The cron for a choice, as walaa/ai/tell.py writes it (null: only when you ask). */
export function whenCron(choice: WhenChoice, time: string, day: string): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  let [h, mi] = m ? [Number(m[1]), Number(m[2])] : [9, 0];
  if (h > 23 || mi > 59) [h, mi] = [9, 0];
  if (choice === "every_day") return `${mi} ${h} * * *`;
  if (choice === "weekdays") return `${mi} ${h} * * 1-5`;
  if (choice === "every_week") return `${mi} ${h} * * ${DOW[day] ?? 1}`;
  if (choice === "every_month") {
    const d = Number(day);
    return `${mi} ${h} ${d >= 1 && d <= 28 ? d : 1} * *`;
  }
  return null;
}

/** A plan to fill in yourself (no AI connected, or it couldn't answer). */
export function emptyPlan(words: string): TellPlan {
  return {
    ok: true,
    question: null,
    task: words.split(/\s+/).slice(0, 6).join(" "),
    when: { choice: "when_i_ask", time: "", day: "", cron: null },
    steps: [],
    sites: [],
    asksFirst: [],
    route: "show",
    why: "",
    tools: [],
    skill: null,
    missing: [],
  };
}

/** What the bloc writer gets: your words, the plan as you changed it, and your values. */
export function blocRequest(plan: TellPlan, words: string, values: string[]): string {
  const lines = [words.trim(), "", `Task: ${plan.task}`];
  const cron = whenCron(plan.when.choice, plan.when.time, plan.when.day);
  if (cron) lines.push(`It runs on its own: cron ${cron}`);
  lines.push("Steps:", ...plan.steps.filter((s) => s.trim()).map((s) => `- ${s}`));
  const asks = plan.asksFirst.filter((s) => s.trim());
  if (asks.length) lines.push("Ask me first:", ...asks.map((s) => `- ${s}`));
  const told = plan.missing.map((m, i) => [m.ask, (values[i] ?? "").trim()]).filter(([, v]) => v);
  if (told.length) lines.push("Values:", ...told.map(([q, v]) => `- ${q} ${v}`));
  return lines.join("\n").slice(0, 3000);
}

const HOST = /^(?=.{1,253}$)([a-z0-9-]{1,63}\.)+[a-z]{2,63}$/;

/** "https://Shop.example.com/admin" → "shop.example.com", or null if it isn't a site name. */
export function siteOf(text: string): string | null {
  const host = text
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split("/")[0];
  return HOST.test(host) ? host : null;
}
