// Small helpers for files you pick or drop on a page.

/** A file as a data URL (data:image/png;base64,…), to show it or send it. */
export function readAsDataUrl(f: File, error = "That file couldn't be read."): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error(error));
    r.readAsDataURL(f);
  });
}

/** A file as plain base64 (what the server takes for an upload). */
export async function readAsBase64(f: File, error?: string): Promise<string> {
  return (await readAsDataUrl(f, error)).split(",", 2)[1] ?? "";
}

/** example.com from https://www.example.com/page ("" when it isn't a link). */
export function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** A picture we may show: a https link or one of Walaa's own (/…); anything else is left out. */
export const shownPicture = (img: string) => (img.startsWith("https://") || img.startsWith("/") ? img : "");
