import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import Module from "node:module";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** The VS Code extension (editors/vscode-bloc), run with a fake "vscode" module. */
const DIR = resolve(__dirname, "../../../../editors/vscode-bloc");

class SnippetString {
  constructor(value) {
    this.value = value;
  }
}
const fakeVscode = {
  SnippetString,
  Range: class {},
  CompletionItem: class {},
  CompletionItemKind: {},
  workspace: {},
  window: {},
  languages: {},
};
const load = Module._load;
Module._load = (request, ...rest) => (request === "vscode" ? fakeVscode : load(request, ...rest));
const ext = createRequire(import.meta.url)(resolve(DIR, "extension.js"));

function doc(text) {
  const lines = text.split("\n");
  return { lineAt: (i) => ({ text: lines[i] }), lineCount: lines.length };
}

describe("the VS Code extension", () => {
  it("turns the editor's templates into VS Code snippets", () => {
    expect(ext.snippetOf('ask me "${question}" -> ${ok}').value).toBe('ask me "${1:question}" -> ${2:ok}');
    expect(ext.snippetOf("if ${condition}:\n  ${}").value).toBe("if ${1:condition}:\n  $2");
  });

  it("knows the names set above a line", () => {
    const d = doc('input city = "Rabat"\nfind "ps5 in {city}" -> offers\nfor each o in offers:\n  set best = o\n  tell me "{b');
    const names = [...ext.namesBefore(d, 4).keys()];
    expect(names).toEqual(expect.arrayContaining(["city", "offers", "o", "best", "result"]));
    expect([...ext.namesBefore(d, 1).keys()]).not.toContain("offers");
  });

  it("knows what a value has, for the list after a dot", () => {
    const d = doc(
      [
        'input stock = [{name: "PS5", "the price": 4200, extra: {a: 1, b: 2}}]',
        'find "ps5" -> offers',
        "set cheap = offers.filter(o => o.price < 300)",
        "for each item in stock:",
        "  set r = {total: 1, count: [1, 2]}",
        "for each o in cheap:",
        "  tell me x",
      ].join("\n"),
    );
    expect(ext.recordKeys('{name: "a, b: c", "the price": 1, extra: {a: 1}}')).toEqual(["name", "the price", "extra"]);
    expect(ext.shapeOf(d, "item", 4).fields).toEqual(["name", "the price", "extra"]);
    expect(ext.shapeOf(d, "offers", 2).fields).toContain("cheapest");
    expect(ext.shapeOf(d, "o", 6).fields).toContain("price");
    expect(ext.shapeOfPath(d, "offers.first", 2).fields).toContain("title");
    expect(ext.shapeOf(d, "r", 5).fields).toEqual(["total", "count"]);
    expect(ext.shapeOf(d, "nothing_here", 6)).toBeNull();
  });

  it("knows which value of a function the cursor is on", () => {
    const known = (n) => ["round", "map", "add"].includes(n);
    expect(ext.callAt("set x = round(price * 2, ", known)).toMatchObject({ name: "round", commas: 1 });
    expect(ext.callAt("set x = map([1, 2], ", known)).toMatchObject({ name: "map", commas: 1 });
    expect(ext.callAt("set x = prices.map(", known)).toMatchObject({ name: "map", method: true, commas: 0 });
    expect(ext.callAt('tell me "a, (b {round(x, ', known)).toMatchObject({ name: "round", commas: 1 });
    expect(ext.callAt('tell me "round(x, ', known)).toBeNull();
    expect(ext.callAt("set x = round(1) + 2", known)).toBeNull();
    expect(ext.callAt("if (a, ", known)).toBeNull();
  });

  it("finds where a name is set and the functions a bloc defines", () => {
    const d = doc(
      ["define add(a, b):", "  return a + b", 'input city = "Rabat"', 'find "x {city}" -> offers', "set n = add(1, 2)"].join(
        "\n",
      ),
    );
    expect(ext.defines(d).get("add")).toEqual({ line: 0, params: ["a", "b"] });
    expect(ext.whereSet(d, "add", 4)).toEqual({ line: 0, column: 7 });
    expect(ext.whereSet(d, "city", 4)).toEqual({ line: 2, column: 6 });
    expect(ext.whereSet(d, "offers", 4)).toEqual({ line: 3, column: 19 });
    expect(ext.whereSet(d, "b", 1)).toEqual({ line: 0, column: 14 });
  });

  it("has a grammar whose every rule is a valid pattern", () => {
    const grammar = JSON.parse(readFileSync(resolve(DIR, "syntaxes/bloc.tmLanguage.json"), "utf-8"));
    const patterns = [];
    const walk = (x) => {
      if (Array.isArray(x)) x.forEach(walk);
      else if (x && typeof x === "object")
        for (const [k, v] of Object.entries(x)) {
          if ((k === "match" || k === "begin" || k === "end") && typeof v === "string") patterns.push(v);
          else walk(v);
        }
    };
    walk(grammar);
    expect(patterns.length).toBeGreaterThan(15);
    for (const p of patterns) expect(() => new RegExp(p, "u")).not.toThrow();
    const pkg = JSON.parse(readFileSync(resolve(DIR, "package.json"), "utf-8"));
    expect(pkg.contributes.languages[0].extensions).toEqual([".bloc"]);
  });
});
