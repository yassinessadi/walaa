import { useEffect, useState } from "react";

const DAY = 24 * 60 * 60 * 1000;

/** useState that survives a reload of the page (kept in this browser for a day). */
export function useStored<T>(key: string, start: T, keepMs = DAY) {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(`walaa:${key}`) ?? "null") as { at: number; v: T } | null;
      return saved && Date.now() - saved.at < keepMs ? saved.v : start;
    } catch {
      return start;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(`walaa:${key}`, JSON.stringify({ at: Date.now(), v: value }));
    } catch {
      // storage full or blocked: the value lives until the page closes
    }
  }, [key, value]);
  return [value, setValue] as const;
}
