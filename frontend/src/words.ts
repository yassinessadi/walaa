// Small helpers that turn data into words, shared by the pages (the same wording as the classic dashboard).

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "5 min ago", "in 2 hours". */
export function when(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const s = (now - new Date(iso).getTime()) / 1000;
  if (Number.isNaN(s)) return "";
  if (Math.abs(s) < 60) return s >= 0 ? "just now" : "in a moment";
  const a = Math.abs(s);
  const txt =
    a < 3600
      ? plural(Math.round(a / 60), "min")
      : a < 86400
        ? plural(Math.round(a / 3600), "hour")
        : plural(Math.round(a / 86400), "day");
  return s >= 0 ? `${txt} ago` : `in ${txt}`;
}

const clock = (d: Date) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** "Today 09:00", "Tomorrow 09:00", "Monday 09:00". */
export function nextText(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return "—";
  const d = new Date(iso);
  const tomorrow = new Date(now.getTime() + 86400000);
  if (d.toDateString() === now.toDateString()) return `Today ${clock(d)}`;
  if (d.toDateString() === tomorrow.toDateString()) return `Tomorrow ${clock(d)}`;
  return `${d.toLocaleDateString([], { weekday: "long" })} ${clock(d)}`;
}

const DAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"];

/** "0 9 * * 1-5" -> "weekdays 09:00" (anything else stays as it is). */
export function cronText(cron: string): string {
  const [m, h, dom, mon, dow] = (cron || "").split(/\s+/);
  if (!/^\d+$/.test(m || "") || !/^\d+$/.test(h || "") || mon !== "*") return cron;
  const at = `${h.padStart(2, "0")}:${m.padStart(2, "0")}`;
  if (dom === "*" && dow === "*") return `every day ${at}`;
  if (dom === "*" && dow === "1-5") return `weekdays ${at}`;
  if (dom === "*" && /^[0-7]$/.test(dow)) return `${DAYS[+dow]} ${at}`;
  if (/^\d+$/.test(dom) && dow === "*") return `day ${dom} of each month ${at}`;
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
  if (!src || src === "cli") return "Terminal";
  const fixed: Record<string, string> = { dashboard: "Dashboard", telegram: "Telegram", "claude-desktop": "Claude Desktop" };
  if (fixed[src]) return fixed[src];
  if (src.startsWith("schedule:")) return "Schedule";
  if (src.startsWith("bloc:")) return `Bloc ${src.slice(5)}`;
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
  };
  return words[result ?? ""] ?? (result ?? "").replace(/-/g, " ");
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
  return hit ? hit[1] : t.split("\n")[0].slice(0, 200);
}

/** 130 -> "2 h 10 min". */
export function duration(minutes: number): string {
  const m = Math.round(minutes);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}

/** "09:30" from a time. */
export const hhmm = (iso: string | null | undefined) => (iso ? clock(new Date(iso)) : "");
