import { describe, expect, it } from "vitest";
import { slugOf, toCsv, toNote } from "./SaveResults";

describe("saving search results", () => {
  it("names a list, sheet or note like Walaa does", () => {
    expect(slugOf("Used iPhone 13 — Rabat!")).toBe("used-iphone-13-rabat");
    expect(slugOf("Café crème")).toBe("cafe-creme");
    expect(slugOf("طقس الرباط")).toBe("search-results");
  });

  it("writes a CSV Excel reads, Arabic and commas included", () => {
    const csv = toCsv([
      { title: "مقهى, الرباط", url: "https://a", price: 30 },
      { title: "B", url: "https://b", snippet: 'says "hi"' },
    ]);
    expect(csv.startsWith("\ufeff")).toBe(true);
    const [head, one, two] = csv.slice(1).split("\r\n");
    expect(head).toBe("title,url,price,snippet");
    expect(one).toBe('"مقهى, الرباط",https://a,30,');
    expect(two).toBe('B,https://b,,"says ""hi"""');
  });

  it("writes a note of numbered links", () => {
    expect(toNote("cats", [{ title: "A [x]", url: "https://a", snippet: "cute" }])).toBe(
      "Search: cats\n\n1. [A x](https://a) — cute",
    );
  });
});
