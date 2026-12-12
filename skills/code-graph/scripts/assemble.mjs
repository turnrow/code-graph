#!/usr/bin/env node
// Fill the viewer template's five markers. A plain string replace, plus the
// escaping each marker needs: HTML text for the title and subtitle, and
// "</" -> "<\/" inside the JSON script blocks so no value can close the tag.
// It reads the structure and curation files; it never writes either of them.
//
// Usage: node assemble.mjs <structure.json> <curation.json> <out.html> --title "…" --subtitle "…"
//          [--framework <framework catalog.json>] [--controls <control registry.json>]
//   structure.json: { layers: [{id,name,sub}], nodes: [...], edges: [...], violations?: [...] }
//   curation.json:  { "<file>": { character, what, why, ... }, "_meta": {...} }
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i > -1 ? args[i + 1] : ""; };
const [structurePath, curationPath, outPath] = args;
if (!structurePath || !curationPath || !outPath) {
  console.error('Usage: node assemble.mjs <structure.json> <curation.json> <out.html> --title "…" --subtitle "…"');
  process.exit(2);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const template = fs.readFileSync(path.join(here, "viewer-template.html"), "utf8");
const structure = JSON.parse(fs.readFileSync(structurePath, "utf8"));
const curation = JSON.parse(fs.readFileSync(curationPath, "utf8"));
// Keys starting with "_" are metadata, not nodes; "_meta.ref_urls" maps references
// (ADR-004, SEC-01, ...) to links, and is the only part of _meta the viewer reads.
const meta = curation._meta ?? {};
for (const k of Object.keys(curation)) if (k.startsWith("_")) delete curation[k];
const viewerMeta = {};
if (meta.ref_urls) viewerMeta.ref_urls = meta.ref_urls;
// Optional: --framework <catalog.json> (e.g. frameworks/tsc2017.json) and --controls <registry.json>
// turn on the criteria view. Both are read, never written.
if (flag("--framework")) viewerMeta.framework = JSON.parse(fs.readFileSync(flag("--framework"), "utf8"));
if (flag("--controls")) viewerMeta.registry = JSON.parse(fs.readFileSync(flag("--controls"), "utf8"));
if (Object.keys(viewerMeta).length) curation._meta = viewerMeta;
if (viewerMeta.registry) {
  const known = new Set(Object.keys(viewerMeta.registry.controls ?? {}));
  const unknown = Object.entries(curation).filter(([k]) => !k.startsWith("_"))
    .flatMap(([f, v]) => (v.controls ?? []).filter((c) => !known.has(c.id)).map((c) => `${f} → ${c.id}`));
  if (unknown.length) console.warn(`Controls not in the registry: ${unknown.join(", ")}`);
}

const html = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const json = (v) => JSON.stringify(v).replace(/<\//g, "<\\/").replace(/<!--/g, "<\\!--");

const { layers, ...data } = structure;
if (!Array.isArray(layers) || layers.length === 0) throw new Error("structure.json needs a non-empty layers array");
const ids = new Set(data.nodes.map((n) => n.id));
const orphans = Object.keys(curation).filter((k) => !k.startsWith("_") && !ids.has(k));
if (orphans.length) console.warn(`Orphaned curation (no such node): ${orphans.join(", ")}`);

const out = template
  .replaceAll("__TITLE__", html(flag("--title")))
  .replace("__SUBTITLE__", html(flag("--subtitle")))
  .replace("__LAYERS__", () => json(layers))
  .replace("__DATA__", () => json(data))
  .replace("__CURATION__", () => json(curation));
const left = out.match(/__(TITLE|SUBTITLE|LAYERS|DATA|CURATION)__/g);
if (left) throw new Error("Unfilled markers: " + left.join(", "));
fs.writeFileSync(outPath, out);
console.log(`Wrote ${outPath}: ${data.nodes.length} nodes, ${data.edges.length} edges, ${Object.keys(curation).filter((k) => !k.startsWith("_")).length} curated, ${(out.length / 1024).toFixed(0)} KB`);
