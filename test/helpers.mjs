// Shared helpers: run a script from the skill and read JSON it wrote.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SCRIPTS = path.join(ROOT, "skills/code-graph/scripts");
export const EXAMPLE = path.join(ROOT, "examples/notes-app");
export const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cg-test-"));
export const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));

export function script(name, args) {
  return execFileSync(process.execPath, [path.join(SCRIPTS, name), ...args], { encoding: "utf8" });
}
/** Like script(), but returns { status, stdout, stderr } instead of throwing. */
export function scriptResult(name, args) {
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, name), ...args], { encoding: "utf8" });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** Extract and arrange the example once per test file. */
export function buildExample() {
  const dir = tmp();
  const raw = path.join(dir, "raw.json"), structure = path.join(dir, "structure.json");
  script("extract-ts.mjs", [EXAMPLE, raw, "--seeds", "src", "--exclude", "\\.test\\.ts$", "--tests", "\\.test\\.ts$"]);
  script("arrange.mjs", [raw, path.join(EXAMPLE, "code-graph.config.json"), structure]);
  return { dir, raw, structure };
}
