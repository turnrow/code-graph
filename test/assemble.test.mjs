import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EXAMPLE, buildExample, scriptResult, tmp } from "./helpers.mjs";

const { structure } = buildExample();
const build = (curation, extra = []) => {
  const dir = tmp(), cur = path.join(dir, "cur.json"), out = path.join(dir, "out.html");
  fs.writeFileSync(cur, JSON.stringify(curation));
  const r = scriptResult("assemble.mjs", [structure, cur, out, "--title", 'Notes <app> & "co"', "--subtitle", "sub", ...extra]);
  return { ...r, html: r.status === 0 ? fs.readFileSync(out, "utf8") : "" };
};

test("fills every marker and escapes the title as HTML", () => {
  const r = build({});
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.html, /__(TITLE|SUBTITLE|LAYERS|DATA|CURATION)__/);
  assert.match(r.html, /<title>Notes &lt;app&gt; &amp; &quot;co&quot;<\/title>/);
});

test("curation text can't close the script block it is embedded in", () => {
  const r = build({ "src/lib/db.ts": { what: "</script><script>alert(1)</script>" } });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.html.includes("</script><script>alert(1)"));
  assert.ok(r.html.includes("<\\/script><script>alert(1)<\\/script>"));
});

test("warns about curation for files that aren't in the graph", () => {
  assert.match(build({ "src/gone.ts": { what: "x" } }).stderr, /Orphaned curation .*src\/gone\.ts/);
});

test("carries the framework catalog and control registry for the criteria view", () => {
  const fw = path.join(path.dirname(fileURLToPath(import.meta.url)), "../skills/code-graph/frameworks/tsc2017.json");
  const r = build({}, ["--framework", fw, "--controls", path.join(EXAMPLE, "code-graph/controls.json")]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.html, /"EX-TEN-01"/);
  assert.match(r.html, /"CC6\.1"/);
});
