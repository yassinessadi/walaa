import { afterEach, describe, expect, it, vi } from "vitest";

function stubBrowser() {
  const store = new Map<string, string>();
  const fired: string[] = [];
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });
  vi.stubGlobal("window", { dispatchEvent: (e: Event) => fired.push(e.type) });
  vi.stubGlobal(
    "Event",
    class {
      constructor(public type: string) {}
    },
  );
  return { store, fired };
}

describe("simple and advanced mode", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("starts simple and remembers advanced, telling the page", async () => {
    const { store, fired } = stubBrowser();
    const { setMode } = await import("./mode");
    expect(store.get("walaa.mode")).toBeUndefined();
    setMode("advanced");
    expect(store.get("walaa.mode")).toBe("advanced");
    expect(fired).toEqual(["walaa-mode"]);
    setMode("simple");
    expect(store.get("walaa.mode")).toBe("simple");
  });
});
