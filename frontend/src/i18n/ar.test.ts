import { afterEach, describe, expect, it } from "vitest";
import ar from "./ar";
import { lang, setLang, t, tn } from ".";
import { cronText, duration, plural, when } from "../words";

// Every t("…") / tr("…") text in the app's code, read as plain text.
const files = import.meta.glob(["../**/*.ts", "../**/*.tsx", "!../**/*.test.ts", "!./**"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

function texts(): Map<string, string> {
  const found = new Map<string, string>();
  for (const [file, code] of Object.entries(files)) {
    for (const m of code.matchAll(/\b(?:t|tr)\(\s*("(?:[^"\\\n]|\\.)*")/g)) {
      const text = JSON.parse(m[1]) as string;
      if (/[A-Za-z]/.test(text)) found.set(text, file);
    }
    for (const m of code.matchAll(/plural\([^,]+, "([^"]+)"/g)) found.set(`{n} ${m[1]}`, file);
  }
  return found;
}

describe("Arabic", () => {
  afterEach(() => setLang("en"));

  it("has every text of the app", () => {
    expect(texts().size).toBeGreaterThan(500);
    const missing = [...texts()].filter(([text]) => !(text in ar)).map(([text, file]) => `${file}: ${text}`);
    expect(missing).toEqual([]);
  });

  it("keeps the same {values} as the English", () => {
    const slots = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    const wrong = Object.entries(ar).filter(([en, a]) => {
      const forms = typeof a === "string" ? [a] : Object.values(a);
      const want = slots(en);
      // a count form may say the number in words ("خطوة واحدة"), never another value
      return forms.some((f) => slots(f).some((s) => !want.includes(s)));
    });
    expect(wrong).toEqual([]);
  });

  it("speaks Arabic, with Arabic counts, and English again after", () => {
    expect(lang()).toBe("en");
    expect(plural(2, "step")).toBe("2 steps");
    setLang("ar");
    expect(t("Needs you")).toBe("بانتظارك");
    expect(t("Stopped at step {n}: {what}", { n: 3, what: "x" })).toBe("توقف عند الخطوة 3: x");
    expect(plural(1, "step")).toBe("خطوة واحدة");
    expect(plural(2, "step")).toBe("خطوتان");
    expect(plural(5, "step")).toBe("5 خطوات");
    expect(plural(11, "step")).toBe("11 خطوة");
    expect(tn(3, "{n} item", "{n} items")).toBe("3 عناصر");
    expect(t("A text nobody translated")).toBe("A text nobody translated");
    expect(duration(130)).toBe("2 س 10 د");
    expect(cronText("0 9 * * 1-5")).toBe("أيام العمل 09:00");
    expect(when(new Date(Date.now() - 120000).toISOString())).toBe("منذ دقيقتين");
    setLang("en");
    expect(t("Needs you")).toBe("Needs you");
  });
});
