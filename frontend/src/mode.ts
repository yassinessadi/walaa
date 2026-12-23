import { useCallback, useSyncExternalStore } from "react";

/**
 * Simple or advanced mode. Simple (the default) shows what a shop owner needs every week: teach a
 * task, the skills, what needs you, lists, the store, automations, search and history. Advanced also
 * shows the Blocs editor, agents, servers, people, plugins, addresses and making connectors.
 * It only hides menu items and buttons: every page still opens from its link, and nothing is turned off.
 * Kept in this browser.
 */
export type Mode = "simple" | "advanced";

const KEY = "walaa.mode";
const EVENT = "walaa-mode";

function read(): Mode {
  try {
    return localStorage.getItem(KEY) === "advanced" ? "advanced" : "simple";
  } catch {
    return "simple";
  }
}

function subscribe(changed: () => void) {
  const onStorage = (e: StorageEvent) => e.key === KEY && changed();
  window.addEventListener(EVENT, changed);
  window.addEventListener("storage", onStorage); // another tab changed it
  return () => {
    window.removeEventListener(EVENT, changed);
    window.removeEventListener("storage", onStorage);
  };
}

export function setMode(mode: Mode) {
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    // storage blocked: the mode stays as it was
  }
  window.dispatchEvent(new Event(EVENT));
}

/** The mode, and a way to change it (every part of the page follows at once). */
export function useMode() {
  const mode = useSyncExternalStore(subscribe, read, () => "simple" as Mode);
  const change = useCallback((m: Mode) => setMode(m), []);
  return [mode, change] as const;
}

/** True in advanced mode. */
export function useAdvanced(): boolean {
  return useMode()[0] === "advanced";
}
