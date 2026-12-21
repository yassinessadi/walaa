// Writes src/generated/openapi.d.ts: TypeScript types for every server endpoint,
// read from the server's own OpenAPI description (no server needs to be running).
// Run it after changing an endpoint:  npm run api-types
import { execFileSync, execSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const python = [join(root, ".venv", "Scripts", "python.exe"), join(root, ".venv", "bin", "python")].find(existsSync) ?? "python";

const spec = execFileSync(
  python,
  ["-c", "import json, sys; from walaa.web.server import app; sys.stdout.write(json.dumps(app.openapi(), ensure_ascii=False))"],
  { cwd: root, encoding: "utf-8", env: { ...process.env, PYTHONIOENCODING: "utf-8" }, maxBuffer: 64 * 1024 * 1024 },
);

const out = join(here, "..", "src", "generated");
mkdirSync(out, { recursive: true });
const specFile = join(out, "openapi.json");
writeFileSync(specFile, spec, "utf-8");
// openapi-typescript wants TypeScript 5, so it runs through npx with its own copy.
execSync(`npx --yes openapi-typescript@7 "${specFile}" -o "${join(out, "openapi.d.ts")}"`, { stdio: "inherit" });
rmSync(specFile);
console.log("Wrote src/generated/openapi.d.ts");
