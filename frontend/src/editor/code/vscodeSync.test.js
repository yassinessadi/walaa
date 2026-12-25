import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { FUNCTIONS, STATEMENTS } from "./blocLang";

/** The VS Code extension (editors/vscode-bloc) offers the same statements and functions as this editor.
 *  UPDATE_VSCODE=1 npx vitest run vscodeSync rewrites its copy. */
const FILE = resolve(__dirname, "../../../../editors/vscode-bloc/statements.json");

describe("the VS Code extension", () => {
  it("knows the same statements and functions", () => {
    const now =
      JSON.stringify({ statements: STATEMENTS, functions: FUNCTIONS.map(([name, about]) => ({ name, about })) }, null, 2) + "\n";
    if (process.env.UPDATE_VSCODE) writeFileSync(FILE, now, "utf-8");
    expect(readFileSync(FILE, "utf-8").replace(/\r\n/g, "\n")).toBe(now);
  });
});
