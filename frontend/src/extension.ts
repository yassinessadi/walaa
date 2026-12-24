/** Talk to the Walaa extension in this Chrome (it lets only Walaa's own page ask). */
export function toExtension<T>(id: string, msg: object): Promise<T> {
  type Runtime = { sendMessage: (id: string, m: object, cb: (r: T) => void) => void; lastError?: { message?: string } };
  const runtime = (window as unknown as { chrome?: { runtime?: Runtime } }).chrome?.runtime;
  return new Promise((resolve, reject) => {
    if (!runtime?.sendMessage) return reject(new Error("The Walaa extension isn't in this Chrome"));
    runtime.sendMessage(id, msg, (r) => {
      const err = runtime.lastError;
      if (err) reject(new Error(err.message || "The extension didn't answer"));
      else resolve(r);
    });
  });
}
