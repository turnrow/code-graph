import { test } from "node:test";
import assert from "node:assert/strict";
import { buildExample, readJson } from "./helpers.mjs";

const { raw } = buildExample();
const r = readJson(raw);
const node = (id) => r.nodes.find((n) => n.id === id);

test("finds every source file and no test files", () => {
  assert.deepEqual(r.nodes.map((n) => n.id).sort(), [
    "src/features/notes/search.ts", "src/features/notes/service.ts", "src/features/sharing/links.ts",
    "src/lib/db.ts", "src/lib/log.ts", "src/lib/session.ts", "src/routes/notes.ts", "src/routes/share.ts",
  ]);
});

test("resolves the @/ path alias, including .js specifiers that point at .ts files", () => {
  assert.equal(r.diagnostics.unresolved.length, 0);
  assert.ok(r.edges.some((e) => e.source === "src/routes/share.ts" && e.target === "src/features/sharing/links.ts"));
});

test("types imports as type_import", () => {
  const e = r.edges.find((e) => e.source === "src/features/notes/search.ts" && e.target === "src/routes/notes.ts");
  assert.equal(e.type, "type_import");
});

test("maps each test file to the files it imports", () => {
  assert.deepEqual(node("src/lib/db.ts").tests, ["src/lib/db.test.ts"]);
  assert.deepEqual(node("src/features/notes/service.ts").tests, ["src/features/notes/service.test.ts"]);
  assert.deepEqual(node("src/routes/notes.ts").tests ?? [], []);
});

test("reads in-file metadata: summary, tags and markers with the line they apply to", () => {
  const db = node("src/lib/db.ts").md;
  assert.match(db.summary, /^An in-memory store/);
  assert.deepEqual(db.controls, [{ id: "EX-TEN-01", role: "enforces" }]);
  assert.equal(db.license, "MIT");
  const inv = db.markers.find((m) => m.marker === "INVARIANT");
  assert.equal(inv.symbol, "getNote");
  assert.match(inv.text, /every lookup takes a workspaceId .* guessing an id\.$/);
  assert.equal(node("src/routes/share.ts").md.boundary, "public");
  assert.ok(node("src/features/sharing/links.ts").md.markers.some((m) => m.marker === "SECURITY-EXCEPTION"));
});

test("records file hashes and where the folder sits in its repository", () => {
  assert.match(node("src/lib/db.ts").hash, /^[0-9a-f]{40}$/);
  assert.equal(r.meta.repo_prefix, "examples/notes-app/");
});

test("keeps files whose names have non-ASCII characters", async () => {
  const { execFileSync } = await import("node:child_process");
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { script, tmp } = await import("./helpers.mjs");
  const repo = tmp(), out = path.join(tmp(), "raw.json");
  fs.mkdirSync(path.join(repo, "src"));
  fs.writeFileSync(path.join(repo, "src/café.ts"), "export const a = 1;\n");
  fs.writeFileSync(path.join(repo, "src/b.ts"), 'import { a } from "./café";\nexport const b = a;\n');
  const git = (...a) => execFileSync("git", ["-C", repo, ...a], { stdio: "ignore" });
  git("init", "-q"); git("add", "-A"); git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "t");
  script("extract-ts.mjs", [repo, out, "--seeds", "src"]);
  const g = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.deepEqual(g.nodes.map((n) => n.id).sort(), ["src/b.ts", "src/café.ts"]);
  assert.ok(g.edges.some((e) => e.source === "src/b.ts" && e.target === "src/café.ts"));
});
