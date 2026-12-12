import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { ROOT, readJson, script, tmp } from "./helpers.mjs";

// An invented Astro site: pages, a layout and components, imported through a tsconfig
// alias and relative paths, with a bundled <script>, an is:inline one and JSON-LD.
const FIXTURE = path.join(ROOT, "test/fixtures/astro-site");
const raw = path.join(tmp(), "raw.json");
script("extract-ts.mjs", [FIXTURE, raw, "--seeds", "src", "--exclude", "\\.test\\.ts$", "--tests", "\\.test\\.ts$"]);
const r = readJson(raw);
const node = (id) => r.nodes.find((n) => n.id === id);
const edge = (s, t) => r.edges.find((e) => e.source === s && e.target === t);

test("pages, layouts and components become nodes alongside TypeScript files", () => {
  assert.deepEqual(r.nodes.map((n) => n.id).sort(), [
    "src/components/Header.astro", "src/layouts/Base.astro", "src/lib/greeting.ts", "src/lib/menu.ts", "src/pages/index.astro",
  ]);
  assert.equal(node("src/pages/index.astro").loc, 16, "loc counts the whole file, markup included");
  assert.ok(node("src/pages/index.astro").hash);
});

test("frontmatter imports resolve: .astro through an alias and relatively, .ts through an alias", () => {
  assert.equal(edge("src/pages/index.astro", "src/layouts/Base.astro").line, 7);
  assert.deepEqual(edge("src/pages/index.astro", "src/lib/greeting.ts").names, ["greet"]);
  assert.deepEqual(edge("src/layouts/Base.astro", "src/components/Header.astro").names, ["default"]);
});

test("a bundled <script> is read; is:inline and non-JavaScript scripts are not", () => {
  const e = edge("src/components/Header.astro", "src/lib/menu.ts");
  assert.equal(e.type, "import");
  assert.equal(e.line, 6, "line numbers are the file's own");
  assert.equal(r.edges.filter((e) => e.source === "src/components/Header.astro").length, 1);
  assert.ok(!JSON.stringify(r.diagnostics).includes("never-bundled"));
});

test("a missing .astro import is reported as unresolved", () => {
  assert.deepEqual(r.diagnostics.unresolved, [{ from: "src/pages/index.astro", spec: "./Nope.astro", line: 9 }]);
});

test("components export default; frontmatter exports and in-file metadata are read", () => {
  const page = node("src/pages/index.astro");
  assert.deepEqual(page.exports.map((e) => `${e.name}:${e.kind}`), ["default:component", "prerender:const"]);
  assert.equal(page.md.license, "MIT");
  assert.equal(page.md.summary, "The home page.");
  assert.deepEqual(page.md.markers, [{ marker: "CONVENTION", text: "every page passes a title for the browser tab.", at: 10, line: 11, symbol: "prerender" }]);
  assert.equal(node("src/layouts/Base.astro").md, undefined);
});

test("test files still map to what they import", () => {
  assert.deepEqual(node("src/lib/greeting.ts").tests, ["src/lib/greeting.test.ts"]);
});
