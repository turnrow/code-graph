import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT, SCRIPTS, readJson, tmp } from "./helpers.mjs";

// An invented Python package in a src/ layout: absolute and relative imports,
// submodules imported by name, TYPE_CHECKING, lazy and importlib imports, a missing
// module, a syntax error and a test file.
const FIXTURE = path.join(ROOT, "test/fixtures/py-app");
const PY = process.env.PYTHON ?? "python3";
const raw = path.join(tmp(), "raw.json");
execFileSync(PY, [path.join(SCRIPTS, "extract-py.py"), FIXTURE, raw, "--seeds", "src", "--tests", "(^|/)test_[^/]*\\.py$"], { stdio: "ignore" });
const r = readJson(raw);
const node = (id) => r.nodes.find((n) => n.id === id);
const edges = (s, t) => r.edges.filter((e) => e.source === s && (!t || e.target === t));

test("has the same shape as extract-ts", () => {
  assert.deepEqual(Object.keys(r).sort(), ["diagnostics", "edges", "meta", "nodes"]);
  for (const k of ["extractor", "repo", "repo_url", "repo_prefix", "commit", "seeds", "exclude", "tests", "granularity"]) assert.ok(k in r.meta, k);
  assert.equal(r.meta.repo_prefix, "test/fixtures/py-app/");
  assert.match(r.meta.extractor, /^python 3\./);
  for (const n of r.nodes) {
    assert.deepEqual(Object.keys(n).sort(), ["directives", "exports", "hash", "id", "loc", "source_file", "tests"]);
    assert.match(n.hash, /^[0-9a-f]{40}$/);
  }
  for (const k of ["external_packages", "unresolved", "dynamic_unresolvable", "out_of_scope_targets"]) assert.ok(k in r.diagnostics, k);
});

test("every tracked .py file in the seeds is a node; tests are not", () => {
  assert.deepEqual(r.nodes.map((n) => n.id).sort(), [
    "src/shelf/__init__.py", "src/shelf/broken.py", "src/shelf/catalog.py", "src/shelf/models.py", "src/shelf/plugins.py",
    "src/shelf/pricing.py", "src/shelf/search.py", "src/shelf/storage/__init__.py", "src/shelf/storage/db.py",
  ]);
});

test("absolute imports resolve through src/, relative ones through the package", () => {
  const c = "src/shelf/catalog.py";
  assert.deepEqual(edges(c, "src/shelf/storage/db.py").map((e) => [e.names, e.line]), [[["db"], 8], [["connect", "Row"], 10]]);
  assert.deepEqual(edges(c, "src/shelf/pricing.py").map((e) => [e.names, e.type]), [[["pricing"], "import"]]);
  assert.deepEqual(edges("src/shelf/__init__.py").map((e) => [e.target, e.names]), [["src/shelf/catalog.py", ["Catalog"]]]);
});

test("edge types: TYPE_CHECKING is type_import; lazy and importlib imports are dynamic_import", () => {
  const c = "src/shelf/catalog.py";
  assert.equal(edges(c, "src/shelf/models.py")[0].type, "type_import");
  assert.deepEqual(edges(c, "src/shelf/search.py").map((e) => [e.type, e.line]), [["dynamic_import", 21]]);
  assert.deepEqual(edges(c, "src/shelf/plugins.py").map((e) => [e.type, e.line]), [["dynamic_import", 27]]);
  assert.deepEqual(r.diagnostics.dynamic_unresolvable, [{ from: c, line: 28, expr: "name" }]);
});

test("the standard library and installed packages are external; missing repo modules are unresolved", () => {
  assert.deepEqual(Object.keys(r.diagnostics.external_packages).sort(), ["__future__", "dataclasses", "importlib", "json", "requests", "sqlite3", "typing"]);
  assert.deepEqual(r.diagnostics.unresolved, [
    { from: "src/shelf/search.py", spec: ".missing", line: 1 },
    { from: "src/shelf/storage/db.py", spec: "shelf.nowhere", line: 2 },
  ]);
});

test("exports: public top-level names, or __all__ with re-exports", () => {
  assert.deepEqual(node("src/shelf/catalog.py").exports.map((e) => `${e.name}:${e.kind}:${e.line}`), ["LIMIT:const:15", "Catalog:class:19", "load:function:25"]);
  assert.deepEqual(node("src/shelf/__init__.py").exports, [{ name: "Catalog", kind: "re-export", line: 4 }]);
});

test("a file that doesn't parse is still a node and is reported", () => {
  assert.deepEqual(node("src/shelf/broken.py").exports, []);
  assert.deepEqual(r.diagnostics.parse_errors.map((e) => [e.file, e.line]), [["src/shelf/broken.py", 1]]);
});

test("test files map to the files they import directly", () => {
  assert.deepEqual(node("src/shelf/catalog.py").tests, ["tests/test_catalog.py"]);
  assert.deepEqual(node("src/shelf/pricing.py").tests, ["tests/test_catalog.py"]);
  assert.deepEqual(node("src/shelf/models.py").tests, []);
});

test("--roots overrides where absolute imports resolve", () => {
  const out = path.join(tmp(), "raw.json");
  execFileSync(PY, [path.join(SCRIPTS, "extract-py.py"), FIXTURE, out, "--seeds", "src", "--roots", "."], { stdio: "ignore" });
  const x = readJson(out);
  assert.equal(x.edges.filter((e) => e.source === "src/shelf/catalog.py" && e.target === "src/shelf/storage/db.py").length, 1, "only the relative import resolves");
});

test("cli.mjs build and check run the Python extractor from extract.language", () => {
  const out = tmp();
  const cli = (...a) => spawnSync(process.execPath, [path.join(SCRIPTS, "cli.mjs"), ...a], { encoding: "utf8" });
  const config = path.join(FIXTURE, "code-graph.config.json");
  const b = cli("build", "--config", config, "--out", out);
  assert.equal(b.status, 0, b.stderr);
  assert.ok(fs.existsSync(path.join(out, "code-graph.html")));
  // A curation of a Python file passes check --strict when its hash matches.
  const dir = tmp();
  const cur = path.join(dir, "curation.json");
  const hash = node("src/shelf/pricing.py").hash;
  fs.writeFileSync(cur, JSON.stringify({ "src/shelf/pricing.py": { what: "Formats prices.", curated_hash: hash, gotchas: [{ kind: "convention", text: "Prices are whole cents.", where: "price", line: 1 }] } }));
  const cfg = path.join(dir, "code-graph.config.json");
  fs.writeFileSync(cfg, JSON.stringify({ ...readJson(config), repo: FIXTURE, curation: cur }));
  const c = cli("check", "--config", cfg, "--out", tmp(), "--strict");
  assert.equal(c.status, 0, c.stdout + c.stderr);
});
