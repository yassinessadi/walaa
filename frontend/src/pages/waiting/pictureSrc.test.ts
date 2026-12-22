import { describe, expect, it } from "vitest";
import { pictureSrc } from "./ReviewEditor";

describe("pictureSrc", () => {
  it("shows web pictures and pictures of your folders, nothing else", () => {
    expect(pictureSrc("https://x.test/a.png")).toBe("https://x.test/a.png");
    expect(pictureSrc("pictures/2026/cat.png")).toBe("/files/picture?path=pictures%2F2026%2Fcat.png");
    expect(pictureSrc("pictures/../secret.png")).toBe("");
    expect(pictureSrc("http://x.test/a.png")).toBe("");
    expect(pictureSrc("pictures/notes.txt")).toBe("");
  });
});
