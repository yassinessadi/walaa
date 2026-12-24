// Small helpers that turn data into words, shared by the pages (in the chosen language).
import { locale, t, t as tr, tn } from "./i18n";

/** plural(3, "step") -> "3 steps"; Arabic comes from the "{n} step" entry of ar.ts. */
export const plural = (n: number, word: string) => tn(n, `{n} ${word}`, `{n} ${word}s`);

/** "5 min ago", "in 2 hours". */
export function when(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const s = (now - new Date(iso).getTime()) / 1000;
  if (Number.isNaN(s)) return "";
  if (Math.abs(s) < 60) return s >= 0 ? t("just now") : t("in a moment");
  const a = Math.abs(s);
  const txt =
    a < 3600
      ? plural(Math.round(a / 60), "min")
      : a < 86400
        ? plural(Math.round(a / 3600), "hour")
        : plural(Math.round(a / 86400), "day");
  return s >= 0 ? t("{time} ago", { time: txt }) : t("in {time}", { time: txt });
}

const clock = (d: Date) => d.toLocaleTimeString(locale() ?? [], { hour: "2-digit", minute: "2-digit" });

/** "Today 09:00", "Tomorrow 09:00", "Monday 09:00". */
export function nextText(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return "—";
  const d = new Date(iso);
  const tomorrow = new Date(now.getTime() + 86400000);
  if (d.toDateString() === now.toDateString()) return t("Today {time}", { time: clock(d) });
  if (d.toDateString() === tomorrow.toDateString()) return t("Tomorrow {time}", { time: clock(d) });
  return `${d.toLocaleDateString(locale() ?? [], { weekday: "long" })} ${clock(d)}`;
}

const DAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"];

/** "0 9 * * 1-5" -> "weekdays 09:00" (anything else stays as it is). */
export function cronText(cron: string): string {
  const [m, h, dom, mon, dow] = (cron || "").split(/\s+/);
  if (!/^\d+$/.test(m || "") || !/^\d+$/.test(h || "") || mon !== "*") return cron;
  const at = `${h.padStart(2, "0")}:${m.padStart(2, "0")}`;
  if (dom === "*" && dow === "*") return t("every day {time}", { time: at });
  if (dom === "*" && dow === "1-5") return t("weekdays {time}", { time: at });
  if (dom === "*" && /^[0-7]$/.test(dow)) return `${t(DAYS[+dow])} ${at}`;
  if (/^\d+$/.test(dom) && dow === "*") return t("day {day} of each month {time}", { day: dom, time: at });
  return cron;
}

/** "09:30" + "1-5" -> "30 9 * * 1-5". */
export function cronOf(time: string, days: string): string {
  const [h, m] = (time || "09:00").split(":").map((x) => String(Number(x) || 0));
  return `${m} ${h} * * ${days}`;
}

export const TZ_CITY = (Intl.DateTimeFormat().resolvedOptions().timeZone || "local").split("/").pop()!.replace(/_/g, " ");

export const RUN_STATUS: Record<string, [string, "success" | "warning" | "default" | "error"]> = {
  done: ["Done", "success"],
  waiting: ["Waited for you", "warning"],
  stopped: ["Stopped", "default"],
  failed: ["Failed", "error"],
};

/** Where a run was started from. */
export function sourceText(src: string | null | undefined): string {
  if (!src || src === "cli") return t("Terminal");
  const fixed: Record<string, string> = { dashboard: "Dashboard", telegram: "Telegram", "claude-desktop": "Claude Desktop" };
  if (fixed[src]) return t(fixed[src]);
  if (src.startsWith("schedule:")) return t("Schedule");
  if (src.startsWith("bloc:")) return t("Bloc {name}", { name: src.slice(5) });
  return src;
}

/** Why a step ended, in words. */
export function friendlyResult(result: string | null | undefined): string {
  const words: Record<string, string> = {
    "not-found": "couldn't find it on the page",
    "stopped-by-you": "you stopped it",
    "no-effect": "the page didn't move on",
    "blocked-site": "a site it isn't allowed on",
    "waiting-for-you": "it needed you to type something",
    "waiting-approval": "it waited for your OK",
    "approval-expired": "nobody answered in time",
    "skipped-slip": "skipped, as you chose",
    shown: "you showed me how",
  };
  const known = words[result ?? ""];
  return known ? t(known) : (result ?? "").replace(/-/g, " ");
}

const FRIENDLY_ERRORS: [RegExp, string][] = [
  [/Target page, context or browser has been closed/i, "The browser window was closed during the run."],
  [/net::ERR_INTERNET_DISCONNECTED|net::ERR_NAME_NOT_RESOLVED/i, "No internet connection, or the site's address didn't work."],
  [/Timeout \d+ms exceeded/i, "The page took too long to respond."],
  [/net::ERR_CONNECTION_REFUSED/i, "The site refused the connection (is it running?)."],
];

/** A technical error as one short sentence. */
export function friendlyError(text: string | null | undefined): string {
  const t = String(text ?? "");
  const hit = FRIENDLY_ERRORS.find(([re]) => re.test(t));
  return hit ? tr(hit[1]) : t.split("\n")[0].slice(0, 200);
}

/** 130 -> "2 h 10 min". */
export function duration(minutes: number): string {
  const m = Math.round(minutes);
  if (m < 60) return t("{m} min", { m });
  return m % 60 ? t("{h} h {m} min", { h: Math.floor(m / 60), m: m % 60 }) : t("{h} h", { h: Math.floor(m / 60) });
}

/** "09:30" from a time. */
export const hhmm = (iso: string | null | undefined) => (iso ? clock(new Date(iso)) : "");
