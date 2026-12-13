import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { SCRIPTS, tmp } from "./helpers.mjs";
import { checkMetadata, formatReport, startsWithUseServer } from "../skills/code-graph/scripts/metadata.mjs";

// An invented repo, written to a temp folder and committed so `git ls-files` sees it.
function repo(files) {
  const dir = tmp();
  for (const [p, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
    fs.writeFileSync(path.join(dir, p), text);
  }
  const git = (...a) => execFileSync("git", a, { cwd: dir, stdio: "ignore" });
  git("init", "-q");
  git("add", "-A");
  return dir;
}

const HEADER = (tags = "") => `// SPDX-FileCopyrightText: 2026 Example Co
// SPDX-License-Identifier: MIT

/**
 * @file Stores notes for the signed-in person.
${tags}
 */
`;
const DOCS = {
  "docs/REQS.md": "| ID | Need |\n| --- | --- |\n| NOTE-01 | Save notes |\n| NOTE-02 | Share notes |\n",
  "docs/adr/001-store.md": "# 001 Store notes in one table\n",
  "controls.json": JSON.stringify({ controls: { "EX-ISO-01": { name: "Isolation" }, "EX-POL-01": { name: "Policy", noncode: true } } }),
};
const META = {
  licenses: ["MIT"],
  copyright: true,
  requirements: { file: "docs/REQS.md", pattern: "^\\|\\s*([A-Z]+-\\d+)\\s*\\|" },
  adrs: { dir: "docs/adr" },
  entries: "^src/routes/",
};
const run = (files, meta = META, opts = {}) => {
  const dir = repo({ ...DOCS, ...files });
  return checkMetadata(dir, meta, { controls: path.join(dir, "controls.json"), ...opts });
};
const msgs = (r) => r.errors.map((e) => `${e.file}:${e.line}: ${e.msg}`);

test("a fully tagged file passes and is reported", () => {
  const r = run({
    "src/notes.ts": HEADER(" * @req NOTE-01, NOTE-02\n * @adr 001\n * @control EX-ISO-01 enforces") +
      "// INVARIANT: every query carries the owner id.\nexport const q = 1;\n",
  });
  assert.deepEqual(msgs(r), []);
  assert.equal(r.report.header, 1);
  assert.equal(r.report.markers.INVARIANT, 1);
  assert.deepEqual(r.report.controls["EX-ISO-01"], [{ file: "src/notes.ts", role: "enforces" }]);
  assert.deepEqual(r.files[0].markers, [{ marker: "INVARIANT", line: 10, applies_to: 11 }]);
});

test("unknown IDs, roles, boundaries and APG names are errors", () => {
  const r = run({
    "src/a.ts": HEADER(" * @req NOTE-09\n * @adr 007\n * @control EX-ISO-01 owns\n * @boundary everyone\n * @a11y-pattern popup") + "export {};\n",
  });
  const m = msgs(r).join("\n");
  assert.match(m, /@req NOTE-09 is not in docs\/REQS.md/);
  assert.match(m, /@adr 007 is not a known decision/);
  assert.match(m, /@control EX-ISO-01: role must be one of/);
  assert.match(m, /@boundary must be one of/);
  assert.match(m, /@a11y-pattern popup is not a WAI-ARIA APG pattern name/);
  assert.match(m, /EX-ISO-01 is a code control but no file has @control EX-ISO-01/);
  assert.doesNotMatch(m, /EX-POL-01/, "non-code controls need no file");
});

test("a tag whose source isn't configured is off, and using it is an error", () => {
  const r = run({ "src/a.ts": HEADER(" * @req NOTE-01\n * @control EX-ISO-01 enforces") + "export {};\n" },
    { licenses: ["MIT"] }, { controls: undefined });
  const m = msgs(r).join("\n");
  assert.match(m, /@req is not used in this repo/);
  assert.match(m, /@control is not used in this repo/);
  assert.deepEqual(r.report.controls, {});
});

test("license lines: identifier must be known and needs the copyright line", () => {
  const m = msgs(run({
    "src/a.ts": "// SPDX-License-Identifier: GPL-3.0\nexport {};\n",
    "src/b.ts": "// SPDX-FileCopyrightText: 2026 Example Co\n// SPDX-License-Identifier: MIT\nexport {};\n",
  })).join("\n");
  assert.match(m, /src\/a.ts:1: unknown license identifier GPL-3.0/);
  assert.match(m, /src\/a.ts:1: SPDX-License-Identifier without SPDX-FileCopyrightText/);
  assert.doesNotMatch(m, /src\/b.ts/);
});

test("the copyright line is required only when the repo asks for it", () => {
  const files = { "src/a.ts": "// SPDX-License-Identifier: MIT\nexport {};\n" };
  assert.match(msgs(run(files)).join("\n"), /without SPDX-FileCopyrightText/);
  assert.deepEqual(msgs(run(files, { ...META, copyright: false }, { controls: undefined })), []);
});

test("a registry with controls: false leaves @control off", () => {
  const r = run({ "src/a.ts": "export {};\n" }, { ...META, controls: false });
  assert.deepEqual(msgs(r), []);
});

test("an ID source with a file needs a pattern", () => {
  assert.throws(() => run({}, { requirements: { file: "docs/REQS.md" } }), /needs a "pattern"/);
});

test("without a licenses list any identifier is accepted", () => {
  const r = run({ "src/a.ts": "// SPDX-FileCopyrightText: x\n// SPDX-License-Identifier: Apache-2.0\nexport {};\n" }, {}, { controls: undefined });
  assert.deepEqual(msgs(r), []);
});

test("header placement: one @file block, before code, and tags only inside it", () => {
  const m = msgs(run({
    "src/late.ts": "export const x = 1;\n/**\n * @file Too late.\n */\n",
    "src/two.ts": HEADER() + "/**\n * @file Again.\n */\nexport {};\n",
    "src/stray.ts": HEADER() + "export {};\n/**\n * @control EX-ISO-01 enforces\n */\nexport const y = 1;\n",
  })).join("\n");
  assert.match(m, /src\/late.ts:2: @file block must come before any code/);
  assert.match(m, /src\/two.ts:\d+: more than one @file block/);
  assert.match(m, /src\/stray.ts:\d+: @control belongs in the @file block/);
});

test("markers: known names, text, and code after them", () => {
  const m = msgs(run({
    "src/m.ts": "// INVARIENT: typo\nconst a = 1;\n// SECURITYEXCEPTION: no dash\nconst b = 2;\n// CONVENTION:\nconst c = 3;\n// INVARIANT: nothing follows\n",
  })).join("\n");
  assert.doesNotMatch(m, /INVARIENT/, "a near-miss that isn't one dash away is just a comment");
  assert.match(m, /src\/m.ts:3: write the marker as SECURITY-EXCEPTION/);
  assert.match(m, /src\/m.ts:5: CONVENTION marker has no text/);
  assert.match(m, /src\/m.ts:7: INVARIANT marker is not followed by code/);
});

test("entry points: routes by pattern, and 'use server' after any leading comments", () => {
  const long = HEADER(" * @req NOTE-01\n *\n * A longer description\n * over several lines.") ;
  const files = {
    "src/routes/notes.ts": "export const GET = () => 1;\n",
    "src/actions.ts": long + '"use server";\nexport async function save() {}\n',
    "src/plain.ts": "export const z = 'use server';\n",
  };
  const r = run(files, { ...META, require: ["boundary"] });
  assert.equal(r.report.entries, 2);
  const m = msgs(r).join("\n");
  assert.match(m, /src\/routes\/notes.ts:1: entry point without @boundary/);
  assert.match(m, /src\/actions.ts:1: entry point without @boundary/);
  assert.doesNotMatch(m, /plain/);
  assert.equal(run(files, { ...META, useServer: false }).report.entries, 1);
});

test("startsWithUseServer skips license lines, block comments and a shebang", () => {
  assert.ok(startsWithUseServer("#!/usr/bin/env node\n// a\n/** b\n * c */\n'use server';"));
  assert.ok(!startsWithUseServer("const x = 1;\n'use server';"));
});

test("require turns coverage gaps into errors", () => {
  const r = run({ "src/bare.ts": "export {};\n" }, { ...META, require: ["spdx", "file"] });
  assert.deepEqual(msgs(r).filter((x) => x.startsWith("src/")), [
    "src/bare.ts:1: missing SPDX license lines",
    "src/bare.ts:1: missing @file header",
  ]);
  assert.throws(() => run({}, { require: ["everything"] }), /unknown rule "everything"/);
});

test("scope and ignore limit which files are checked", () => {
  const r = run({ "src/a.ts": "export {};\n", "tools/b.ts": "export {};\n", "dist/c.js": "x;\n" },
    { ...META, scope: "^src/" });
  assert.equal(r.report.files, 1);
});

test("Prisma classification runs only when configured", () => {
  const schema = `/// A person. @class confidential personal
model Person {
  id String
  /// @class restricted @retention NOTE-01 @erase cascade
  token String
  /// @class secret
  note String
  /// @erase NOTE-77
  other String
}
model Tag {
  id String
}
`;
  assert.equal(run({ "db/schema.prisma": schema }).schema, null);
  const r = run({ "db/schema.prisma": schema }, { ...META, prisma: "db/schema.prisma", require: ["class"] });
  assert.equal(r.schema.models, 2);
  assert.equal(r.schema.classified, 1);
  // A field's own @class overrides the model's, so Person.note is no longer personal. A field
  // that only inherits its model's tags is reported as the model.
  assert.deepEqual(r.schema.personalNoErase, ["Person"]);
  assert.deepEqual(r.schema.confidentialNoRetention, ["Person", "Person.other"]);
  const m = msgs(r).join("\n");
  assert.match(m, /db\/schema.prisma:6: @class must be one of/);
  assert.match(m, /db\/schema.prisma:8: @erase NOTE-77: use a requirement ID, cascade, expiry or kept <reason>/);
  assert.match(m, /model Tag has no @class/);
});

test("@erase takes expiry, kept <reason> and lists; relation fields are skipped", () => {
  const schema = `/// @class restricted personal @retention indefinite @erase kept (append-only audit record)
model Audit {
  id String
  owner Person
}
/// @class internal personal @retention minutes @erase expiry
model Code {
  id String
}
/// @class confidential personal @retention NOTE-01 @erase NOTE-01, cascade
model Person {
  id String
  /// @erase forever
  name String
}
/// @class confidential personal @retention indefinite
model Lead {
  id String
}
`;
  const r = run({ "db/schema.prisma": schema }, { ...META, prisma: "db/schema.prisma" });
  assert.deepEqual(r.schema.personalNoErase, ["Lead"]);
  assert.deepEqual(r.schema.personalIndefinite, ["Audit", "Lead"]);
  assert.deepEqual(r.schema.kept, ["Audit"]);
  const m = msgs(r).filter((x) => x.startsWith("db/schema.prisma"));
  assert.equal(m.length, 1);
  assert.match(m[0], /:13: @erase forever: use a requirement ID, cascade, expiry or kept <reason>/);
  const { stdout } = formatReport(r, "META.md", { gaps: true });
  assert.match(stdout, /no erasure path 1 · kept indefinitely 2 · deliberately kept 1/);
  assert.match(stdout, /No erasure path:\n {2}Lead/);
  assert.match(stdout, /Kept indefinitely:\n {2}Audit\n {2}Lead/);
  assert.doesNotMatch(formatReport(r).stdout, /No erasure path:/);
});

test("cli.mjs metadata prints the report and exits 1 on problems", () => {
  const dir = repo({ ...DOCS, "src/a.ts": HEADER(" * @req NOTE-05") + "export {};\n" });
  fs.writeFileSync(path.join(dir, "code-graph.config.json"),
    JSON.stringify({ controls: "controls.json", metadata: { ...META, spec: "META.md" } }));
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, "cli.mjs"), "metadata", "--config", path.join(dir, "code-graph.config.json")], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^Code metadata \(META.md\)/);
  assert.match(r.stdout, /@file headers {3}1 of 1 files/);
  assert.match(r.stderr, /src\/a.ts:4: @req NOTE-05 is not in docs\/REQS.md/);
  assert.match(r.stdout, /2 problem\(s\)\./);
  assert.ok(!fs.existsSync(path.join(dir, "ast-raw.json")), "metadata writes nothing");
});
