import { useSyncExternalStore } from "react";
import ar from "./ar";

/**
 * The app's language: English (the words in the code) or Arabic (ar.ts), right to left.
 *
 * t("Needs you") gives the text in the chosen language; a text without a translation stays in
 * English, so nothing breaks while translations are added. Values go in braces:
 * t("Saved {n} rows", { n: 3 }). Counts: tn(n, "{n} item", "{n} items"), which in Arabic uses
 * the right form for 1, 2, 3-10 and 11+ (ar.ts gives { one, two, few, many, other }).
 *
 * The language is a setting of Walaa (Settings, owner only; the server and Telegram use it
 * too): the app reads it from /health and keeps a copy here so the first paint is right.
 */
export type Lang = "en" | "ar";
export type Forms = { zero?: string; one?: string; two?: string; few?: string; many?: string; other: string };
export type Dict = Record<string, string | Forms>;

export const LANGS: { value: Lang; label: string }[] = [
  { value: "en", label: "English" },
  { value: "ar", label: "العربية" },
];
const DICTS: Record<Lang, Dict> = { en: {}, ar };
const KEY = "walaa.lang";
const EVENT = "walaa-lang";

function stored(): Lang {
  try {
    return localStorage.getItem(KEY) === "ar" ? "ar" : "en";
  } catch {
    return "en";
  }
}

let current: Lang = typeof localStorage === "undefined" ? "en" : stored();

export const lang = () => current;
export const isRtl = (l: Lang = current) => l === "ar";
/** For dates and numbers: Arabic with the digits used in Morocco (0-9). */
export const locale = (l: Lang = current) => (l === "ar" ? "ar-MA" : undefined);

type Vars = Record<string, string | number | null | undefined>;

function fill(text: string, vars?: Vars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (all, k: string) => (k in vars ? String(vars[k] ?? "") : all));
}

/** A text of the app in the chosen language. */
export function t(text: string, vars?: Vars): string {
  const found = DICTS[current][text];
  return fill(typeof found === "string" ? found : typeof found === "object" ? found.other : text, vars);
}

/** A count with its word: tn(3, "{n} item", "{n} items"). */
export function tn(n: number, one: string, many: string, vars?: Vars): string {
  const all = { n, ...vars };
  const found = DICTS[current][one];
  if (current !== "en" && found) {
    if (typeof found === "string") return fill(found, all);
    const form = new Intl.PluralRules(current).select(n) as keyof Forms;
    return fill(found[form] ?? found.other, all);
  }
  return fill(n === 1 ? one : many, all);
}

function apply(l: Lang) {
  if (typeof document === "undefined") return;
  document.documentElement.lang = l;
  document.documentElement.dir = isRtl(l) ? "rtl" : "ltr";
}
apply(current);

/** Change the language here (the setting itself is saved by api.setLanguage). */
export function setLang(l: Lang) {
  if (l === current) return;
  current = l;
  try {
    localStorage.setItem(KEY, l);
  } catch {
    // storage blocked: it stays until the page closes
  }
  apply(l);
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT));
}

function subscribe(changed: () => void) {
  window.addEventListener(EVENT, changed);
  return () => window.removeEventListener(EVENT, changed);
}

/** The language, following every change (the app re-renders in the new one). */
export function useLang(): Lang {
  return useSyncExternalStore(subscribe, lang, () => "en" as Lang);
}
