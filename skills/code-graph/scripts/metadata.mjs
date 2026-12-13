#!/usr/bin/env node
// Checks the in-file metadata described in references/in-file-metadata.md: license
// lines, the @file header and its tags, line markers, and optional Prisma data
// classification. Every rule that depends on a repo (which tags are required, where
// requirement and decision IDs come from, the controls registry, the schema) comes
// from the "metadata" section of code-graph.config.json; a rule a repo doesn't
// configure is off.
//
//   node metadata.mjs <repo> <config.json> [--controls <registry.json>] [--require=a,b] [--json]
//
// Errors exit 1; coverage is printed so a repo can tighten one rule at a time.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MARKERS = ["INVARIANT", "CONVENTION", "SECURITY-EXCEPTION", "A11Y-EXCEPTION", "I18N-EXEMPT"];
export const ROLES = ["implements", "enforces", "evidences", "depends-on"];
export const BOUNDARIES = ["public", "authenticated", "agent", "internal"];
export const LEVELS = ["public", "internal", "confidential", "restricted"];
export const REQUIRABLE = ["spdx", "file", "boundary", "class"];
// WAI-ARIA Authoring Practices pattern names (https://www.w3.org/WAI/ARIA/apg/patterns/).
export const APG = new Set([
  "accordion", "alert", "alertdialog", "breadcrumb", "button", "carousel", "checkbox",
  "combobox", "dialog", "disclosure", "feed", "grid", "landmarks", "link", "listbox", "menu",
  "menubar", "menu-button", "meter", "radio", "slider", "slider-multithumb", "spinbutton",
  "switch", "table", "tabs", "toolbar", "tooltip", "treeview", "treegrid", "window-splitter",
]);
const HEADER_TAGS = new Set(["file", "req", "adr", "control", "boundary", "a11y-pattern"]);

// A Server Action file starts with "use server" once its leading comments (license
// lines, the @file header) are skipped, however long those are.
const LEADING_COMMENTS = /^(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|#![^\n]*)*/;
export const startsWithUseServer = (text) => /^(["'])use server\1/.test(text.replace(LEADING_COMMENTS, ""));

const splitIds = (v) => v.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
const re = (s, flags = "") => (s ? new RegExp(s, flags) : null);

// Reads IDs out of a file with a pattern whose first group is the ID, plus file names in
// an optional folder. Returns null when the source isn't configured (the tag is off).
function idsFrom(root, src) {
  if (!src) return null;
  const ids = new Set();
  if (src.file) {
    if (!src.pattern) throw new Error(`metadata: ${src.file} needs a "pattern" whose first group is the ID`);
    const text = fs.readFileSync(path.join(root, src.file), "utf8");
    for (const m of text.matchAll(new RegExp(src.pattern, "gm"))) ids.add(m[1]);
  }
  if (src.dir) {
    const dp = re(src.dirPattern ?? "^(\\d{3})-");
    for (const f of fs.readdirSync(path.join(root, src.dir))) {
      const m = f.match(dp);
      if (m) ids.add(m[1]);
    }
  }
  return ids;
}

export function checkMetadata(root, meta = {}, { controls: controlsPath, require: extraRequire = [] } = {}) {
  const REQUIRE = new Set([...(meta.require ?? []), ...extraRequire]);
  for (const r of REQUIRE)
    if (!REQUIRABLE.includes(r)) throw new Error(`metadata.require: unknown rule "${r}" (use ${REQUIRABLE.join(", ")})`);
  const LICENSES = meta.licenses ? new Set(meta.licenses) : null;
  const REQ_IDS = idsFrom(root, meta.requirements);
  const ADR_IDS = idsFrom(root, meta.adrs);
  const CONTROLS = controlsPath && meta.controls !== false ? (JSON.parse(fs.readFileSync(controlsPath, "utf8")).controls ?? {}) : null;
  const reqName = meta.requirements?.file ?? "the requirements";
  const ctlName = controlsPath ? path.relative(root, controlsPath).split(path.sep).join("/") : "the controls registry";
  const entryRe = re(meta.entries);
  const ignore = re(meta.ignore ?? "^(node_modules|dist)/");
  const scope = re(meta.scope);

  const errors = [];
  const err = (file, line, msg) => errors.push({ file, line, msg });

  const files = execFileSync("git", ["ls-files", "-z", "--", ...(meta.files ?? ["*.ts", "*.tsx", "*.js", "*.mjs"])], {
    cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
  })
    .split("\0")
    .filter((f) => f && !(ignore && ignore.test(f)) && !/\.d\.ts$/.test(f))
    .filter((f) => !scope || scope.test(f));

  const report = { files: 0, spdx: 0, header: 0, entries: 0, entriesWithBoundary: 0, markers: {}, controls: {} };
  for (const m of MARKERS) report.markers[m] = 0;
  if (CONTROLS) for (const id of Object.keys(CONTROLS)) report.controls[id] = [];
  const tagged = [];

  for (const f of files) {
    const text = fs.readFileSync(path.join(root, f), "utf8");
    const lines = text.split("\n");
    report.files++;
    const rec = { file: f, summary: null, tags: {}, markers: [] };

    const spdx = lines.slice(0, 6).map((l) => l.match(/^\/\/\s*SPDX-License-Identifier:\s*(\S+)/)).find(Boolean);
    if (spdx) {
      report.spdx++;
      if (LICENSES && !LICENSES.has(spdx[1]))
        err(f, lines.findIndex((l) => l.includes("SPDX-License-Identifier")) + 1, `unknown license identifier ${spdx[1]}`);
      if (meta.copyright && !lines.slice(0, 6).some((l) => /^\/\/\s*SPDX-FileCopyrightText:\s*\S/.test(l)))
        err(f, 1, "SPDX-License-Identifier without SPDX-FileCopyrightText");
    } else if (REQUIRE.has("spdx")) err(f, 1, "missing SPDX license lines");

    const blocks = [...text.matchAll(/\/\*\*([\s\S]*?)\*\//g)];
    const fileBlocks = blocks.filter((b) => /(^|\n)\s*\*?\s*@file\b/.test(b[1]));
    const lineOf = (idx) => text.slice(0, idx).split("\n").length;
    if (fileBlocks.length > 1) err(f, lineOf(fileBlocks[1].index), "more than one @file block");
    if (fileBlocks.length) {
      const b = fileBlocks[0];
      const before = text.slice(0, b.index).replace(/^\s*\/\/.*$/gm, "").replace(/^#!.*$/m, "").trim();
      if (before) err(f, lineOf(b.index), "@file block must come before any code");
      report.header++;
      const body = b[1].split("\n").map((l) => l.replace(/^\s*\*\s?/, ""));
      let current = null;
      for (const l of body) {
        const t = l.match(/^@([a-z0-9-]+)\s*(.*)$/);
        if (t) {
          current = { tag: t[1], value: t[2] };
          (rec.tags[t[1]] ??= []).push(current);
        } else if (current && l.trim()) current.value += " " + l.trim();
        else if (!l.trim()) current = current?.tag === "file" ? null : current;
      }
      const at = lineOf(b.index);
      for (const [tag, vals] of Object.entries(rec.tags)) {
        if (!HEADER_TAGS.has(tag)) continue;
        for (const { value } of vals) {
          const v = value.trim();
          if (tag === "file") {
            if (!v) err(f, at, "@file has no summary");
            rec.summary = v;
          }
          if (tag === "req") {
            if (!REQ_IDS) err(f, at, "@req is not used in this repo (no metadata.requirements in the config)");
            else for (const id of splitIds(v)) if (!REQ_IDS.has(id)) err(f, at, `@req ${id} is not in ${reqName}`);
          }
          if (tag === "adr") {
            if (!ADR_IDS) err(f, at, "@adr is not used in this repo (no metadata.adrs in the config)");
            else for (const id of splitIds(v).map((x) => x.replace(/^ADR-/, "")))
              if (!ADR_IDS.has(id)) err(f, at, `@adr ${id} is not a known decision`);
          }
          if (tag === "control") {
            const [id, role, ...extra] = v.split(/\s+/);
            if (!CONTROLS) err(f, at, "@control is not used in this repo (no controls registry in the config)");
            else if (!CONTROLS[id]) err(f, at, `@control ${id} is not in ${ctlName}`);
            else if (!ROLES.includes(role) || extra.length) err(f, at, `@control ${id}: role must be one of ${ROLES.join(", ")}`);
            else report.controls[id].push({ file: f, role });
          }
          if (tag === "boundary" && !BOUNDARIES.includes(v)) err(f, at, `@boundary must be one of ${BOUNDARIES.join(", ")}`);
          if (tag === "a11y-pattern" && !APG.has(v)) err(f, at, `@a11y-pattern ${v} is not a WAI-ARIA APG pattern name`);
        }
      }
    } else if (REQUIRE.has("file")) err(f, 1, "missing @file header");

    for (const b of blocks) {
      if (fileBlocks[0] && b.index === fileBlocks[0].index) continue;
      const stray = b[1].match(/(^|\n)\s*\*?\s*@(req|control|boundary|a11y-pattern)\b/);
      if (stray) err(f, lineOf(b.index), `@${stray[2]} belongs in the @file block`);
    }

    if ((entryRe && entryRe.test(f)) || (meta.useServer !== false && startsWithUseServer(text))) {
      report.entries++;
      if (rec.tags.boundary) report.entriesWithBoundary++;
      else if (REQUIRE.has("boundary")) err(f, 1, "entry point without @boundary");
    }

    lines.forEach((l, i) => {
      const m = l.match(/^\s*\/\/\s*([A-Z0-9]+(?:-[A-Z0-9]+)*):\s*(.*)$/);
      if (!m) return;
      const near = MARKERS.find((k) => k.replace(/-/g, "") === m[1].replace(/-/g, ""));
      if (!MARKERS.includes(m[1])) {
        if (near) err(f, i + 1, `write the marker as ${near}`);
        return;
      }
      if (!m[2].trim()) err(f, i + 1, `${m[1]} marker has no text`);
      let j = i + 1;
      while (j < lines.length && (/^\s*\/\//.test(lines[j]) || /^\s*\/?\*/.test(lines[j]) || !lines[j].trim())) j++;
      if (j >= lines.length) err(f, i + 1, `${m[1]} marker is not followed by code`);
      report.markers[m[1]]++;
      rec.markers.push({ marker: m[1], line: i + 1, applies_to: j + 1 });
    });

    if (rec.summary || rec.markers.length || Object.keys(rec.tags).length) tagged.push(rec);
  }

  if (CONTROLS)
    for (const [id, c] of Object.entries(CONTROLS))
      if (!c.noncode && !report.controls[id].length)
        err(ctlName, 1, `${id} is a code control but no file has @control ${id}`);

  const schemaReport = meta.prisma ? checkSchema(root, meta.prisma, REQ_IDS, REQUIRE, err) : null;
  return { errors, report, schema: schemaReport, files: tagged };
}

function checkSchema(root, schemaPath, REQ_IDS, REQUIRE, err) {
  const schema = fs.readFileSync(path.join(root, schemaPath), "utf8").split("\n");
  const out = {
    models: 0,
    classified: 0,
    personalNoErase: new Set(),
    personalIndefinite: new Set(),
    kept: new Set(),
    confidentialNoRetention: new Set(),
  };
  // Relation fields point at other models; only stored columns are classified.
  const MODEL_NAMES = new Set(schema.map((l) => l.match(/^model\s+(\w+)/)?.[1]).filter(Boolean));
  let pending = [], model = null;
  schema.forEach((l, i) => {
    const doc = l.match(/^\s*\/\/\/(.*)$/);
    if (doc) {
      pending.push({ text: doc[1], line: i + 1 });
      return;
    }
    const tagsOf = () => {
      const t = {};
      for (const p of pending)
        for (const m of p.text.matchAll(/@(class|retention|erase)\s+([^@]+)/g)) t[m[1]] = { v: m[2].trim(), line: p.line };
      return t;
    };
    const mm = l.match(/^model\s+(\w+)\s*\{/);
    const fm = model && l.match(/^\s+(\w+)\s+(\w+)/);
    if (fm && MODEL_NAMES.has(fm[2])) {
      pending = [];
      return;
    }
    if (mm || fm) {
      const t = tagsOf();
      if (t.class) {
        const [lvl, ...rest] = t.class.v.split(/\s+/);
        if (!LEVELS.includes(lvl) || rest.some((r) => r !== "personal"))
          err(schemaPath, t.class.line, `@class must be one of ${LEVELS.join(", ")}, optionally followed by personal`);
      }
      if (t.erase)
        for (const part of t.erase.v.split(/,(?![^(]*\))/).map((x) => x.trim()))
          if (!(part === "cascade" || part === "expiry" || /^kept\s+\S/.test(part) || (REQ_IDS && REQ_IDS.has(part))))
            err(schemaPath, t.erase.line, `@erase ${part}: use a requirement ID, cascade, expiry or kept <reason>`);
      if (mm) {
        model = { name: mm[1], ...t };
        out.models++;
        if (t.class) out.classified++;
        else if (REQUIRE.has("class")) err(schemaPath, i + 1, `model ${mm[1]} has no @class`);
      } else {
        const cls = (t.class ?? model.class)?.v ?? "";
        const erase = (t.erase ?? model.erase)?.v ?? "";
        const retention = (t.retention ?? model.retention)?.v ?? "";
        // A field that only inherits its model's tags is reported as the model.
        const name = t.class || t.erase || t.retention ? `${model.name}.${fm[1]}` : model.name;
        if (/\bpersonal\b/.test(cls)) {
          if (!erase) out.personalNoErase.add(name);
          if (/^indefinite\b/.test(retention)) out.personalIndefinite.add(name);
          if (/\bkept\b/.test(erase)) out.kept.add(name);
        }
        if (/^(confidential|restricted)/.test(cls) && !retention) out.confidentialNoRetention.add(name);
      }
    }
    if (/^\}/.test(l)) model = null;
    pending = [];
  });
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v instanceof Set ? [...v] : v]));
}

export function formatReport({ errors, report, schema }, spec, { gaps = false } = {}) {
  const pct = (a, b) => (b ? `${a} of ${b}` : "0");
  const out = [`Code metadata${spec ? ` (${spec})` : ""}`,
    `  license lines   ${pct(report.spdx, report.files)} files`,
    `  @file headers   ${pct(report.header, report.files)} files`,
    `  @boundary       ${pct(report.entriesWithBoundary, report.entries)} entry points`,
    `  markers         ${MARKERS.map((m) => `${m} ${report.markers[m]}`).join(" · ")}`];
  const ids = Object.entries(report.controls);
  if (ids.length) out.push(`  controls        ${ids.map(([id, fs]) => `${id} ${fs.length}`).join(" · ")}`);
  if (schema) {
    out.push(`  schema          ${pct(schema.classified, schema.models)} models classified; ${schema.confidentialNoRetention.length} confidential without @retention`);
    out.push(`  personal data   no erasure path ${schema.personalNoErase.length} · kept indefinitely ${schema.personalIndefinite.length} · deliberately kept ${schema.kept.length} (models or fields)`);
    if (gaps)
      for (const [label, list] of [["No erasure path", schema.personalNoErase], ["Kept indefinitely", schema.personalIndefinite]])
        if (list.length) out.push(`\n${label}:\n  ${list.join("\n  ")}`);
  }
  return { stdout: out.join("\n") + `\n\n${errors.length ? `${errors.length} problem(s).` : "No problems."}`, stderr: errors.map((e) => `${e.file}:${e.line}: ${e.msg}`) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [root, configPath, ...rest] = process.argv.slice(2);
  if (!root || !configPath) {
    console.error("Usage: node metadata.mjs <repo> <config.json> [--controls <registry.json>] [--require=a,b] [--json] [--gaps]");
    process.exit(2);
  }
  const flag = (n) => { const i = rest.indexOf(n); return i > -1 ? rest[i + 1] : undefined; };
  const meta = JSON.parse(fs.readFileSync(configPath, "utf8")).metadata ?? {};
  const extra = (rest.find((a) => a.startsWith("--require=")) ?? "--require=").slice(10).split(",").filter(Boolean);
  let result;
  try {
    result = checkMetadata(path.resolve(root), meta, { controls: flag("--controls"), require: extra });
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  if (rest.includes("--json")) process.stdout.write(JSON.stringify(result, null, 1) + "\n");
  else {
    const { stdout, stderr } = formatReport(result, meta.spec, { gaps: rest.includes("--gaps") });
    const [head, tail] = stdout.split("\n\n");
    console.log(head);
    for (const l of stderr) console.error(l);
    console.log("\n" + tail);
  }
  process.exit(result.errors.length ? 1 : 0);
}
