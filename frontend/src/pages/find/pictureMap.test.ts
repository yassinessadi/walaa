import { describe, expect, it } from "vitest";
import type { MapNode } from "../../api";
import { layoutMap } from "./pictureMap";

const node = (id: string, score: number, kind: MapNode["kind"] = "web"): MapNode => ({
  id,
  kind,
  image: "",
  score,
  group: 0,
});

describe("layoutMap", () => {
  const nodes = [node("you", 1, "you"), node("a", 0.95), node("b", 0.9), node("c", 0.2), node("d", 0.25)];
  const links = [
    { a: "you", b: "a", w: 0.95 },
    { a: "c", b: "d", w: 0.9 },
  ];
  const placed = layoutMap(nodes, links);
  const at = Object.fromEntries(placed.map((p) => [p.id, p]));
  const dist = (x: string, y: string) => Math.hypot(at[x].x - at[y].x, at[x].y - at[y].y);

  it("keeps your picture in the middle and look-alikes close to it", () => {
    expect(at.you.x).toBe(450);
    expect(at.you.y).toBe(280);
    expect(dist("you", "a")).toBeLessThan(dist("you", "c"));
  });

  it("never overlaps and stays inside", () => {
    for (let i = 0; i < placed.length; i++) {
      const p = placed[i];
      expect(p.x - p.r).toBeGreaterThanOrEqual(0);
      expect(p.y + p.r).toBeLessThanOrEqual(560);
      for (let j = i + 1; j < placed.length; j++) {
        expect(dist(p.id, placed[j].id)).toBeGreaterThan(p.r + placed[j].r);
      }
    }
  });

  it("is the same every time", () => {
    expect(layoutMap(nodes, links)).toEqual(placed);
  });
});
