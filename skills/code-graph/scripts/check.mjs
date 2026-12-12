#!/usr/bin/env node
// Check a curation file against the code it describes. Reads only; writes nothing.
//
// Usage: node check.mjs <repo> <curation.json> [--structure structure.json]
//          [--controls registry.json] [--strict] [--json]
//
// Errors (exit 1): unknown fields or kinds, a risk without a valid severity, a
// warning whose line is past the end of its file or whose `where` doesn't appear
// on or near that line, controls missing from the registry, entries for files that
// no longer exist. With --strict, stale entries (the file changed since it was
// described) are errors too; otherwise they are listed.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i > -1 ? args[i + 1] : undefined; };
const [repoArg, curationPath] = args;
if (!repoArg || !curationPath) {
  console.error("Usage: node check.mjs <repo> <curation.json> [--structure structure.json] [--controls registry.json] [--strict] [--json]");
  process.exit(2);
}
const repo = path.resolve(repoArg);
const STRICT = args.includes("--strict");
const curation = JSON.parse(fs.readFileSync(curationPath, "utf8"));
const registry = flag("--controls") ? JSON.parse(fs.readFileSync(flag("--controls"), "utf8")) : null;
const structure = flag("--structure") ? JSON.parse(fs.readFileSync(flag("--structure"), "utf8")) : null;
const mdByFile = Object.fromEntries((structure?.nodes ?? []).filter((n) => n.md).map((n) => [n.id, n.md]));

const FIELDS = new Set(["summary", "character", "what", "why", "ux", "when", "if_broken", "detect", "gotchas", "protected",
  "refs", "controls", "curated_commit", "curated_hash", "issue", "depth", "reviewed"]);
const KINDS = new Set(["risk", "convention", "tidy", "note"]);
const SEVERITIES = new Set(["high", "medium", "low"]);
const ROLES = new Set(["implements", "enforces", "evidences", "depends-on"]);

const blobs = Object.fromEntries(
  // -z: raw paths, so names with non-ASCII characters match (git quotes them otherwise).
  execFileSync("git", ["-C", repo, "ls-files", "-s", "-z"], { encoding: "utf8", maxBuffer: 1 << 28 })
    .split("\0").filter(Boolean).map((l) => { const [meta, f] = l.split("\t"); return [f, meta.split(" ")[1]]; }),
);
const lineCache = {};
const linesOf = (f) => (lineCache[f] ??= fs.readFileSync(path.join(repo, f), "utf8").split("\n"));

const errors = [], stale = [], warnings = [];
const err = (file, msg) => errors.push({ file, msg });
let described = 0, risks = 0;

for (const [file, c] of Object.entries(curation)) {
  if (file.startsWith("_")) continue;
  if (!blobs[file]) { err(file, "no such tracked file (renamed or deleted?)"); continue; }
  if (c.what) described++;
  for (const k of Object.keys(c)) if (!FIELDS.has(k)) err(file, `unknown field "${k}"`);
  if (c.curated_hash && c.curated_hash !== blobs[file]) stale.push(file);
  const gotchas = Array.isArray(c.gotchas) ? c.gotchas : c.gotchas ? [c.gotchas] : [];
  for (const g of gotchas) {
    if (typeof g === "string") continue;
    const where = g.where ? `${g.where}${g.line ? ":" + g.line : ""}` : g.line ? `line ${g.line}` : "";
    if (!KINDS.has(g.kind)) err(file, `warning kind "${g.kind}" is not one of ${[...KINDS].join(", ")}`);
    if (g.kind === "risk") {
      risks++;
      if (!SEVERITIES.has(g.severity)) err(file, `risk ${where} needs severity high, medium or low`);
    } else if (g.severity) err(file, `only risks carry a severity (${g.kind} ${where})`);
    if (g.line != null) {
      const L = linesOf(file);
      if (!Number.isInteger(g.line) || g.line < 1 || g.line > L.length) err(file, `${where}: line is outside the file (${L.length} lines)`);
      else if (g.where) {
        // A `where` made of code names must name something on the cited line, or the
        // declaration it sits in (up to 40 lines above). A label with words that aren't
        // in the file ("imports", "the X comment") is descriptive and can't be verified.
        const tokens = g.where.split(/[^A-Za-z0-9_$]+/).filter((t) => /^[A-Za-z_$][\w$]*$/.test(t));
        const whole = L.join("\n");
        const window = L.slice(Math.max(0, g.line - 41), g.line + 3).join("\n");
        if (tokens.length && !tokens.some((t) => window.includes(t))) {
          if (tokens.every((t) => whole.includes(t))) err(file, `${where}: none of ${tokens.join(", ")} is on line ${g.line} or the declaration around it`);
          else warnings.push({ file, msg: `${where}: descriptive label, line not verified` });
        }
      }
    }
  }
  for (const ctl of c.controls ?? []) {
    if (!ROLES.has(ctl.role)) err(file, `control ${ctl.id}: role "${ctl.role}" is not one of ${[...ROLES].join(", ")}`);
    if (registry && !registry.controls?.[ctl.id]) err(file, `control ${ctl.id} is not in the registry`);
  }
  // A fact the file states about itself shouldn't also be curated: one home per fact.
  const md = mdByFile[file];
  if (md?.summary && c.summary) warnings.push({ file, msg: "summary is in the file's @file header; drop it from the curation" });
  if (md?.controls?.length && c.controls?.length) warnings.push({ file, msg: "controls are tagged in the file; drop them from the curation" });
}
if (STRICT) for (const f of stale) err(f, "stale: the file changed since it was described (curated_hash differs)");

const result = { described, risks, stale, errors, warnings };
if (args.includes("--json")) process.stdout.write(JSON.stringify(result, null, 1) + "\n");
else {
  console.log(`${described} files described, ${risks} risks, ${stale.length} stale`);
  for (const f of STRICT ? [] : stale) console.log(`  stale: ${f}`);
  for (const w of warnings) console.log(`  note: ${w.file}: ${w.msg}`);
  for (const e of errors) console.error(`${e.file}: ${e.msg}`);
  console.log(errors.length ? `\n${errors.length} problem(s).` : "\nNo problems.");
}
process.exit(errors.length ? 1 : 0);
