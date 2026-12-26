// A skill's steps as plain sentences, in your language. Steps Walaa wrote itself
// ("Click “Send”") are said again in words; ones the AI or you wrote stay as they are.
import { t } from "../../i18n";

const host = (url: string) => {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
};

const FORMS: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^Open (https?:\/\/\S+)$/, (m) => t("Open {site}", { site: host(m[1]) })],
  [/^Click “(.+)”$/, (m) => t("Click “{what}”", { what: m[1] })],
  [/^You type into “(.+)” yourself \(kept private\)$/, (m) => t("You type “{what}” yourself (kept private)", { what: m[1] })],
  [/^Type into “(.+)”$/, (m) => t("Type into “{what}”", { what: m[1] })],
  [/^Choose an option in “(.+)”$/, (m) => t("Choose an option in “{what}”", { what: m[1] })],
  [/^Press (\w+) in “(.+)”$/, (m) => t("Press {key} in “{what}”", { key: m[1], what: m[2] })],
  [/^Read “(.+)”$/, (m) => t("Read “{what}”", { what: m[1] })],
  [/^Open result #(\d+) in the list$/, (m) => t("Open result #{n} in the list", { n: m[1] })],
];

export function sentence(description: string): string {
  for (const [re, say] of FORMS) {
    const m = description.match(re);
    if (m) return say(m);
  }
  return description;
}

/** Why the test got stuck on a step, in plain words. */
export function stuckReason(
  step: { action: string; label: string; description: string } | undefined,
  result: string | undefined,
  why: string | null | undefined,
): string {
  const what = step?.label || (step ? sentence(step.description) : "");
  if (result === "not-found") return t("I couldn't find “{what}” on the page.", { what });
  if (result === "no-effect" && step && ["fill", "select"].includes(step.action))
    return t("I typed in “{what}”, but the box didn't keep it.", { what });
  if (result === "no-effect") return t("The page didn't move on, as it did when you showed me.");
  return why ? t(why) : t("Something went wrong on this step.");
}

/** "Try it on one client": the words follow what the task works on. */
export function tryWords(variables: Record<string, { label?: string }>): string {
  const labels = Object.entries(variables)
    .map(([k, v]) => `${k} ${v.label ?? ""}`)
    .join(" ")
    .toLowerCase();
  if (/client|customer|عميل|زبون|زبائن/.test(labels)) return t("Try it on one client");
  if (/invoice|فاتورة/.test(labels)) return t("Try it on one invoice");
  if (/order|طلب/.test(labels)) return t("Try it on one order");
  if (/product|item|منتج/.test(labels)) return t("Try it on one product");
  return t("Try it once");
}
