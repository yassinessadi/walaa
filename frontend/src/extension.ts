/** Talk to the Walaa extension in this Chrome (it lets only Walaa's own page ask). */
export function toExtension<T>(id: string, msg: object): Promise<T> {
  type Runtime = { sendMessage: (id: string, m: object, cb: (r: T) => void) => void; lastError?: { message?: string } };
  const runtime = (window as unknown as { chrome?: { runtime?: Runtime } }).chrome?.runtime;
  return new Promise((resolve, reject) => {
    if (!runtime?.sendMessage) return reject(new Error("The Walaa extension isn't in this Chrome"));
    runtime.sendMessage(id, msg, (r) => {
      const err = runtime.lastError;
      if (err)
        reject(
          new Error(
            /port closed|Receiving end does not exist/i.test(err.message || "")
              ? "The Walaa extension in Chrome is too old or was just reloaded: open chrome://extensions, press ⟳ on Walaa, then try again."
              : err.message || "The extension didn't answer",
          ),
        );
      else resolve(r);
    });
  });
}

/** Whether the extension in Chrome is at least this version ("0.11.0"). */
export function atLeast(installed: string | null | undefined, wanted: string): boolean {
  const parts = (v: string) => v.split(".").map((x) => parseInt(x, 10) || 0);
  const [a, b] = [parts(installed || "0"), parts(wanted)];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return true;
}

/** Runs in your Chrome need this version of the extension. */
export const DRIVE_VERSION = "0.11.0";

/** "Let Walaa try it in my Chrome" needs this version of the extension. */
export const TRY_VERSION = "0.12.0";
/** The side panel that shows each step beside your tab while you show a task. */
export const PANEL_VERSION = "0.14.0";
