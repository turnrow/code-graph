#!/usr/bin/env node
// Arrange the extracted graph into lanes and groups, from a config file.
// Structure only: it reads the extractor's JSON and the config, and writes
// structure.json. It never opens a curation file, so it cannot overwrite meaning.
//
// Usage: node arrange.mjs <ast-raw.json> <config.json> <structure.json>
//
// Config (the "arrange" part of code-graph.config.json):
//   lanes:   [{ name, sub, match: [regex, ...], exempt? }]  first match wins, in order
//   rule:    "down" (default) | "none"   dependencies should point to a later lane;
//            an import from a later lane to an earlier one is a rule break.
//            Lanes marked exempt (shared code used everywhere) and tests are not judged.
//   groups:  { rules: [{ match: regex, name: "…$1…" }], aliases: { name: group } }
//            A file's group is the first rule that matches; otherwise its folder.
//   tests:   { name?, sub? }  the tests lane, hidden by default in the viewer
import fs from "node:fs";

const [rawPath, configPath, outPath] = process.argv.slice(2);
if (!rawPath || !configPath || !outPath) {
  console.error("Usage: node arrange.mjs <ast-raw.json> <config.json> <structure.json>");
  process.exit(2);
}
const raw = JSON.parse(fs.readFileSync(rawPath, "utf8"));
const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
const cfg = config.arrange ?? config;

const lanes = (cfg.lanes ?? []).map((l, i) => ({ ...l, id: i, re: (l.match ?? []).map((m) => new RegExp(m)) }));
if (!lanes.length) throw new Error(`${configPath}: arrange.lanes is empty; name at least one lane with the paths it matches`);
const groupRules = (cfg.groups?.rules ?? []).map((r) => ({ re: new RegExp(r.match), name: r.name }));
const aliases = cfg.groups?.aliases ?? {};

// Lane: the first lane whose pattern matches. Unmatched files go to a final "Other"
// lane, and the run says which, so the config can be completed.
const unmatched = [];
let other = null;
function laneOf(f) {
  const l = lanes.find((x) => x.re.some((r) => r.test(f)));
  if (l) return l.id;
  unmatched.push(f);
  other ??= { id: lanes.length, name: "Other", sub: "files no lane in the config matches" };
  return other.id;
}

function groupOf(f) {
  for (const r of groupRules) {
    const m = f.match(r.re);
    if (m) return aliases[r.name.replace(/\$(\d)/g, (_, d) => m[+d] ?? "")] ?? r.name.replace(/\$(\d)/g, (_, d) => m[+d] ?? "");
  }
  const p = f.split("/");
  const g = p.length > 1 ? p[p.length - 2] : p[0].replace(/\.[^.]+$/, "");
  return aliases[g] ?? g;
}

// Shortest unique path suffix as each file's label.
function labels(files) {
  const parts = Object.fromEntries(files.map((f) => [f, f.split("/")]));
  const depth = Object.fromEntries(files.map((f) => [f, 1]));
  for (let changed = true; changed; ) {
    changed = false;
    const byLabel = {};
    for (const f of files) (byLabel[parts[f].slice(-depth[f]).join("/")] ??= []).push(f);
    for (const group of Object.values(byLabel))
      if (group.length > 1)
        for (const f of group) if (depth[f] < parts[f].length) { depth[f]++; changed = true; }
  }
  return (f) => parts[f].slice(-depth[f]).join("/");
}

const indeg = {}, outdeg = {};
for (const e of raw.edges) { indeg[e.target] = (indeg[e.target] ?? 0) + 1; outdeg[e.source] = (outdeg[e.source] ?? 0) + 1; }
const label = labels(raw.nodes.map((n) => n.id));

const nodes = raw.nodes.map((n) => ({
  kind: "source", id: n.id, file: n.id, label: label(n.id), layer: laneOf(n.id), domain: groupOf(n.id),
  in: indeg[n.id] ?? 0, out: outdeg[n.id] ?? 0, loc: n.loc, hash: n.hash, tests: n.tests ?? [],
  directives: n.directives ?? [], exports: (n.exports ?? []).map((x) => x.name ?? x),
  ...(n.md ? { md: n.md } : {}),
}));
const edges = raw.edges.map((e) => ({ s: e.source, t: e.target, r: e.type }));

// Tests: their own lane, one "tests" edge per graphed file a test imports directly.
const testFiles = [...new Set(raw.nodes.flatMap((n) => n.tests ?? []))].sort();
const laneList = [...lanes.map(({ re, match, ...l }) => l), ...(other ? [other] : [])];
if (testFiles.length) {
  const testLane = laneList.length;
  laneList.push({ id: testLane, name: cfg.tests?.name ?? "Tests", sub: cfg.tests?.sub ?? "test files, each connected to the files it imports directly", hidden: true });
  const tLabel = labels(testFiles);
  for (const n of raw.nodes) for (const t of n.tests ?? []) edges.push({ s: t, t: n.id, r: "tests" });
  for (const f of testFiles)
    nodes.push({ kind: "test", id: f, file: f, label: tLabel(f), layer: testLane, domain: "tests", in: 0,
      out: raw.nodes.filter((n) => (n.tests ?? []).includes(f)).length, loc: null, hash: null, tests: [], directives: [], exports: [] });
}

const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
const judged = new Set(lanes.filter((l) => !l.exempt).map((l) => l.id));
const violations = (cfg.rule ?? "down") === "none" ? [] : edges.filter((e) =>
  e.r !== "tests" && judged.has(byId[e.s].layer) && judged.has(byId[e.t].layer) && byId[e.t].layer < byId[e.s].layer);
const ruleText = (cfg.rule ?? "down") === "none" ? "no dependency rule"
  : `dependencies point to a later lane (${[...judged].map((i) => laneList[i].name).join(" → ")}); ${lanes.filter((l) => l.exempt).map((l) => l.name).join(", ") || "no lane"} exempt`;

fs.writeFileSync(outPath, JSON.stringify({ meta: { ...raw.meta, rule: ruleText }, layers: laneList, nodes, edges, violations }, null, 1));

const count = (k) => nodes.filter((n) => n.kind === "source").reduce((a, n) => ((a[n[k]] = (a[n[k]] ?? 0) + 1), a), {});
console.log(JSON.stringify({
  files: nodes.filter((n) => n.kind === "source").length, tests: testFiles.length, edges: edges.length,
  per_lane: Object.fromEntries(Object.entries(count("layer")).map(([k, v]) => [laneList[k].name, v])),
  groups: Object.keys(count("domain")).length, rule_breaks: violations.length,
  ...(unmatched.length ? { unmatched: unmatched.slice(0, 20), unmatched_count: unmatched.length } : {}),
}, null, 1));
