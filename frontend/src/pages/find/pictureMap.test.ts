import { describe, expect, it } from "vitest";
import type { MapNode } from "../../api";
import { dragBy, layoutMap, type Placed } from "./pictureMap";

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

describe("dragBy", () => {
  const placed = [
    { id: "you", kind: "you", image: "", title: "", score: 1, group: 0, x: 450, y: 280, r: 40 },
    { id: "a", kind: "web", image: "", title: "", score: 0.9, group: 0, x: 300, y: 280, r: 24 },
    { id: "b", kind: "web", image: "", title: "", score: 0.8, group: 0, x: 200, y: 280, r: 24 },
    { id: "c", kind: "web", image: "", title: "", score: 0.5, group: 1, x: 600, y: 100, r: 24 },
  ] as Placed[];
  const pos = Object.fromEntries(placed.map((p) => [p.id, { x: p.x, y: p.y }]));
  const links = [
    { a: "a", b: "b", w: 0.9 },
    { a: "a", b: "you", w: 0.95 },
  ];

  it("moves the picture, its linked pictures part of the way, and nothing else", () => {
    const next = dragBy(placed, pos, links, "a", 0, 100);
    expect(next.a).toEqual({ x: 300, y: 380 });
    expect(next.b.y).toBeGreaterThan(280);
    expect(next.b.y).toBeLessThan(380);
    expect(next.you).toEqual(pos.you); // your picture stays
    expect(next.c).toEqual(pos.c);
  });

  it("keeps pictures inside the map", () => {
    const next = dragBy(placed, pos, links, "c", 5000, -5000);
    expect(next.c).toEqual({ x: 900 - 27, y: 27 });
  });
});
