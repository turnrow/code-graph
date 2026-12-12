import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { buildExample, readJson, script, tmp } from "./helpers.mjs";

const { raw, structure } = buildExample();
const s = readJson(structure);
const node = (id) => s.nodes.find((n) => n.id === id);

test("puts each file in the first lane that matches, and tests in a hidden lane", () => {
  assert.deepEqual(s.layers.map((l) => l.name), ["Shared", "Entry points", "Features", "Tests"]);
  assert.equal(node("src/lib/db.ts").layer, 0);
  assert.equal(node("src/routes/share.ts").layer, 1);
  assert.equal(node("src/features/sharing/links.ts").layer, 2);
  assert.equal(s.layers[3].hidden, true);
  assert.equal(node("src/lib/db.test.ts").kind, "test");
});

test("reports exactly the one import that points back up the lanes", () => {
  assert.deepEqual(s.violations.map((e) => [e.s, e.t]), [["src/features/notes/search.ts", "src/routes/notes.ts"]]);
});

test("exempt lanes and test edges are never rule breaks", () => {
  assert.ok(s.edges.some((e) => e.r === "tests"));
  assert.ok(!s.violations.some((e) => e.r === "tests" || node(e.t).layer === 0));
});

test("groups by folder, with aliases applied", () => {
  assert.equal(node("src/lib/db.ts").domain, "shared");
  assert.equal(node("src/routes/notes.ts").domain, "api");
  assert.equal(node("src/features/notes/search.ts").domain, "notes");
});

test("labels are the shortest unique path suffix", () => {
  assert.equal(node("src/features/notes/service.ts").label, "service.ts");
  assert.equal(node("src/routes/notes.ts").label, "notes.ts");
});

test("files no lane matches go to an Other lane, and the run names them", () => {
  const dir = tmp();
  const cfg = path.join(dir, "cfg.json"), out = path.join(dir, "s.json");
  fs.writeFileSync(cfg, JSON.stringify({ arrange: { lanes: [{ name: "Routes", match: ["^src/routes/"] }] } }));
  const report = JSON.parse(script("arrange.mjs", [raw, cfg, out]));
  assert.equal(report.unmatched_count, 6);
  assert.equal(readJson(out).layers[1].name, "Other");
});
