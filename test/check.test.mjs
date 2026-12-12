import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { EXAMPLE, buildExample, readJson, scriptResult, tmp } from "./helpers.mjs";

const { structure } = buildExample();
const curationPath = path.join(EXAMPLE, "code-graph/curation.json");
const controls = path.join(EXAMPLE, "code-graph/controls.json");
const check = (cur, extra = []) => {
  const p = path.join(tmp(), "cur.json");
  fs.writeFileSync(p, JSON.stringify(cur));
  return scriptResult("check.mjs", [EXAMPLE, p, "--structure", structure, "--controls", controls, ...extra]);
};
const base = () => readJson(curationPath);

test("the example's curation passes", () => {
  const r = scriptResult("check.mjs", [EXAMPLE, curationPath, "--structure", structure, "--controls", controls, "--strict"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /5 files described, 5 risks, 0 stale/);
});

test("a warning whose line no longer points at its symbol fails", () => {
  const c = base();
  c["src/features/sharing/links.ts"].gotchas[0].line = 3;
  const r = check(c);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /createLink:3: none of createLink/);
});

test("a line past the end of the file fails", () => {
  const c = base();
  c["src/lib/session.ts"].gotchas[0].line = 999;
  assert.match(check(c).stderr, /line is outside the file/);
});

test("a risk needs a valid severity, and only risks have one", () => {
  const c = base();
  c["src/lib/db.ts"].gotchas[0].severity = "huge";
  c["src/lib/db.ts"].gotchas[1].severity = "low";
  const r = check(c);
  assert.match(r.stderr, /needs severity high, medium or low/);
  assert.match(r.stderr, /only risks carry a severity/);
});

test("unknown fields, unknown controls and missing files fail", () => {
  const c = base();
  c["src/lib/db.ts"].whatt = "typo";
  c["src/lib/db.ts"].controls = [{ id: "EX-NOPE-01", role: "implements" }];
  c["src/gone.ts"] = { what: "deleted" };
  const r = check(c);
  assert.match(r.stderr, /unknown field "whatt"/);
  assert.match(r.stderr, /EX-NOPE-01 is not in the registry/);
  assert.match(r.stderr, /src\/gone\.ts: no such tracked file/);
});

test("a changed file is listed as stale, and fails with --strict", () => {
  const c = base();
  c["src/lib/db.ts"].curated_hash = "0".repeat(40);
  assert.equal(check(c).status, 0);
  assert.match(check(c).stdout, /stale: src\/lib\/db\.ts/);
  assert.equal(check(c, ["--strict"]).status, 1);
});

test("curating what the file already says is flagged", () => {
  const c = base();
  c["src/lib/db.ts"].summary = "duplicate";
  assert.match(check(c).stdout, /summary is in the file's @file header/);
});
