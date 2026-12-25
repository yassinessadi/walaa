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
