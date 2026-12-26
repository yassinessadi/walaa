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

/** The choice behind a cron written by whenCron (null: a cron made some other way). */
export function whenFromCron(cron: string | null | undefined): { choice: WhenChoice; time: string; day: string } | null {
  const f = (cron ?? "").trim().split(/\s+/);
  if (f.length !== 5 || !/^\d+$/.test(f[0]) || !/^\d+$/.test(f[1]) || f[3] !== "*") return null;
  const time = `${f[1].padStart(2, "0")}:${f[0].padStart(2, "0")}`;
  const [, , dom, , dow] = f;
  if (dom === "*" && dow === "*") return { choice: "every_day", time, day: "" };
  if (dom === "*" && dow === "1-5") return { choice: "weekdays", time, day: "" };
  if (dom === "*" && /^[0-7]$/.test(dow)) {
    const n = Number(dow) % 7;
    return { choice: "every_week", time, day: Object.keys(DOW).find((k) => DOW[k] === n) ?? "monday" };
  }
  if (/^\d+$/.test(dom) && dow === "*" && Number(dom) >= 1 && Number(dom) <= 28) return { choice: "every_month", time, day: dom };
  return null;
}

export type IfMissed = "run" | "tell" | "skip";
export type AskIn = "telegram" | "walaa";
type Tr = (text: string, vars?: Record<string, string | number>) => string;

/** One sentence that sums up the Relax choices, in the app's language. */
export function relaxSentence(
  tr: Tr,
  task: string,
  when: { choice: WhenChoice; time: string; day: string },
  ifMissed: IfMissed,
  askIn: AskIn,
): string {
  const time = when.time || "09:00";
  const whenText =
    when.choice === "every_day"
      ? tr("Every day at {time}", { time })
      : when.choice === "weekdays"
        ? tr("Every weekday at {time}", { time })
        : when.choice === "every_week"
          ? tr("Every {day} at {time}", { day: tr(when.day[0].toUpperCase() + when.day.slice(1)), time })
          : tr("On day {day} of every month at {time}", { day: when.day || "1", time });
  const missed = {
    run: tr("if the computer was off, it does it as soon as it's back"),
    tell: tr("if the computer was off, it skips that time and tells you"),
    skip: tr("if the computer was off, it skips that time"),
  }[ifMissed];
  const ask =
    askIn === "telegram"
      ? tr("it asks you on Telegram before anything that sends, pays or deletes")
      : tr("it asks you in Walaa (Needs you) before anything that sends, pays or deletes");
  return tr("{when}, Walaa does “{task}”; {missed}, and {ask}.", { when: whenText, task, missed, ask });
}
