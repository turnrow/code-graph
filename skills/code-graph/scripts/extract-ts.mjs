#!/usr/bin/env node
// Structure-only extractor for TypeScript/JavaScript repos, using the TypeScript
// compiler's parser and module resolver. Writes nodes (one per file, with its
// exported symbols) and edges (imports the parser actually found). It never
// writes meaning: no what/why/character fields come from here.
//
// Usage: node extract-ts.mjs <repoRoot> <outFile> --seeds a,b,c [--exclude regex] [--tests regex]
//
// --tests: test files (matched against git-tracked paths) are read for their imports
// only; each graphed file gets `tests`, the test files that import it DIRECTLY.
// Tests never become nodes. Each node also gets `hash`, its git blob hash, so a
// curation can record which version of the file it describes (Step 8 staleness).
//
// In-file metadata (references/in-file-metadata.md), when the repo uses it, is read
// into `md` per node: license, the @file summary and tags, line markers with the
// code line and symbol they apply to, `server-only`, and Next.js route settings.
// These are statements the file makes about itself, so they are structure, not
// curation: the viewer shows them as "in the code" and lets them win over curation.
//
// Astro components (.astro) are nodes too: their frontmatter and their bundled
// <script> blocks are read as TypeScript, with the markup blanked so line numbers
// stay exact. Imports of .astro files resolve relative to the importer or through
// tsconfig "paths".
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
if (args.length < 2) {
  console.error("Usage: node extract-ts.mjs <repoRoot> <outFile> --seeds a,b,c [--exclude regex] [--tests regex]");
  process.exit(2);
}
const repo = path.resolve(args[0]);
const out = path.resolve(args[1]);

// Load the TypeScript compiler from the graphed project first (same version the
// project compiles with), then from the current directory, then from beside this
// script. It is never installed by this script. A package without the JavaScript
// compiler API (TypeScript 7's native "typescript" package exposes none) is
// skipped, so a project on it is read with the next compiler found.
function hasCompilerApi(t) {
  return Boolean(t && typeof t.createSourceFile === "function" && t.sys && typeof t.resolveModuleName === "function");
}
function loadTypeScript() {
  const skipped = [];
  for (const base of [path.join(repo, "package.json"), path.join(process.cwd(), "package.json"), import.meta.url]) {
    let t;
    try { t = createRequire(base)("typescript"); } catch { continue; /* try the next location */ }
    if (hasCompilerApi(t)) return t;
    skipped.push(`typescript ${t?.version ?? "?"} beside ${base}`);
  }
  if (skipped.length) console.error(`No TypeScript with the JavaScript compiler API found (skipped: ${skipped.join("; ")}).`);
  console.error("typescript not found. Install the project's dependencies, or run\n" +
    "  npm install --ignore-scripts typescript\nin a working folder OUTSIDE the graphed repo and run this script from there.");
  process.exit(1);
}
const ts = loadTypeScript();
const flag = (n) => { const i = args.indexOf(n); return i > -1 ? args[i + 1] : undefined; };
const seeds = (flag("--seeds") ?? "").split(",").filter(Boolean);
const exclude = flag("--exclude") ? new RegExp(flag("--exclude")) : null;
const testsRe = flag("--tests") ? new RegExp(flag("--tests")) : null;
if (out.startsWith(repo + path.sep)) throw new Error("outFile must be OUTSIDE the graphed repo");

const SRC = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|astro)$/;
// -z: raw paths. Without it git quotes names with non-ASCII characters ("caf\303\251.ts")
// and those files silently drop out of the graph.
const tracked = execFileSync("git", ["-C", repo, "ls-files", "-z"], { encoding: "utf8", maxBuffer: 1 << 28 })
  .split("\0").filter(Boolean);
const trackedSet = new Set(tracked);
const inSeed = (f) => seeds.length === 0 || seeds.some((s) => f === s || f.startsWith(s.replace(/\/$/, "") + "/"));
const files = tracked.filter((f) => SRC.test(f) && !f.endsWith(".d.ts") && inSeed(f) && !(exclude && exclude.test(f)));
const fileSet = new Set(files);

const cfgPath = ts.findConfigFile(repo, ts.sys.fileExists, "tsconfig.json");
const options = cfgPath
  ? ts.parseJsonConfigFileContent(ts.readConfigFile(cfgPath, ts.sys.readFile).config, ts.sys, repo).options
  : { allowJs: true, moduleResolution: ts.ModuleResolutionKind.Bundler };
const host = ts.createCompilerHost(options);
const cache = ts.createModuleResolutionCache(repo, (x) => x, options);

const nodes = [], edges = [], external = {}, unresolved = [], dynamic = [], outOfScope = {};
const git = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
// Blob hash per tracked file: changes exactly when the file's content changes.
const blob = Object.fromEntries(git("ls-files", "-s", "-z").split("\0").filter(Boolean)
  .map((l) => { const [meta, file] = l.split("\t"); return [file, meta.split(" ")[1]]; }));
const rel = (abs) => path.relative(repo, abs).split(path.sep).join("/");

const MARKERS = ["INVARIANT", "CONVENTION", "SECURITY-EXCEPTION", "A11Y-EXCEPTION", "I18N-EXEMPT"];
const ROUTE_EXPORTS = new Set(["dynamic", "dynamicParams", "revalidate", "fetchCache", "runtime", "preferredRegion", "maxDuration"]);
function readMetadata(text, sf, lineOf) {
  const md = {};
  const lines = text.split("\n");
  const spdx = lines.slice(0, 6).map((l) => l.match(/^\/\/\s*SPDX-License-Identifier:\s*(\S+)/)).find(Boolean);
  if (spdx) md.license = spdx[1];
  const block = [...text.matchAll(/\/\*\*([\s\S]*?)\*\//g)].find((b) => /(^|\n)\s*\*?\s*@file\b/.test(b[1]));
  if (block) {
    const tags = []; let cur = null;
    for (const l of block[1].split("\n").map((x) => x.replace(/^\s*\*\s?/, ""))) {
      const t = l.match(/^@([a-z0-9-]+)\s*(.*)$/);
      if (t) tags.push((cur = { tag: t[1], value: t[2] }));
      else if (cur && l.trim()) cur.value += " " + l.trim();
      else if (!l.trim()) cur = null;
    }
    const all = (k) => tags.filter((t) => t.tag === k).map((t) => t.value.trim());
    const ids = (k) => all(k).flatMap((v) => v.split(/[,\s]+/)).filter(Boolean);
    if (all("file")[0]) md.summary = all("file")[0];
    if (ids("req").length) md.req = ids("req");
    if (ids("adr").length) md.adr = ids("adr").map((x) => "ADR-" + x.replace(/^ADR-/, ""));
    const ctl = all("control").map((v) => { const [id, role] = v.split(/\s+/); return { id, role }; });
    if (ctl.length) md.controls = ctl;
    if (all("boundary")[0]) md.boundary = all("boundary")[0];
    if (all("a11y-pattern")[0]) md.a11y_pattern = all("a11y-pattern")[0];
  }
  // Markers apply to the next line of code; record that line and the symbol declared on it.
  const declAt = {};
  const visitDecl = (n) => {
    const name = (n.name && ts.isIdentifier(n.name)) ? n.name.text
      : ts.isVariableStatement(n) ? n.declarationList.declarations.map((d) => ts.isIdentifier(d.name) ? d.name.text : null).find(Boolean) : null;
    if (name) declAt[lineOf(n)] ??= name;
    ts.forEachChild(n, visitDecl);
  };
  visitDecl(sf);
  const markers = [];
  lines.forEach((l, i) => {
    const m = l.match(/^\s*\/\/\s*([A-Z0-9]+(?:-[A-Z0-9]+)*):\s*(.*)$/);
    if (!m || !MARKERS.includes(m[1])) return;
    let text = m[2].trim(), j = i + 1;
    while (j < lines.length && /^\s*\/\/\s{3,}\S/.test(lines[j]) && !/^\s*\/\/\s*[A-Z][A-Z0-9-]*:/.test(lines[j])) text += " " + lines[j++].replace(/^\s*\/\/\s*/, "").trim();
    while (j < lines.length && (/^\s*\/\//.test(lines[j]) || /^\s*\/?\*/.test(lines[j]) || !lines[j].trim())) j++;
    markers.push({ marker: m[1], text, at: i + 1, line: j + 1, symbol: declAt[j + 1] ?? null });
  });
  if (markers.length) md.markers = markers;
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier) && !st.importClause && st.moduleSpecifier.text === "server-only") md.server_only = true;
    if (ts.isVariableStatement(st) && (ts.getModifiers?.(st) ?? []).some((x) => x.kind === ts.SyntaxKind.ExportKeyword))
      for (const d of st.declarationList.declarations)
        if (ts.isIdentifier(d.name) && ROUTE_EXPORTS.has(d.name.text) && d.initializer && (ts.isStringLiteral(d.initializer) || ts.isNumericLiteral(d.initializer) || d.initializer.kind === ts.SyntaxKind.FalseKeyword || d.initializer.kind === ts.SyntaxKind.TrueKeyword))
          (md.route ??= {})[d.name.text] = d.initializer.getText(sf).replace(/^["']|["']$/g, "");
  }
  return Object.keys(md).length ? md : null;
}

// The code in an .astro file, as TypeScript with every other line blanked: the
// frontmatter between the opening "---" fences, and each <script> the bundler
// processes (not is:inline, and only JavaScript types).
function astroCode(text) {
  const lines = text.split("\n");
  const keep = new Array(lines.length).fill(false);
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  if (lines[i]?.trim() === "---") {
    let j = i + 1;
    while (j < lines.length && lines[j].trim() !== "---") keep[j++] = true;
    if (j >= lines.length) keep.fill(false);
  }
  const offsets = [];
  let pos = 0;
  for (const l of lines) { offsets.push(pos); pos += l.length + 1; }
  const chars = text.split("").map((c) => (c === "\n" ? "\n" : " "));
  for (let k = 0; k < lines.length; k++)
    if (keep[k]) for (let c = 0; c < lines[k].length; c++) chars[offsets[k] + c] = lines[k][c];
  for (const m of text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = m[1];
    if (/\bis:inline\b/.test(attrs) || /\bsrc\s*=/.test(attrs)) continue;
    const type = attrs.match(/\btype\s*=\s*["']([^"']*)["']/i)?.[1];
    if (type && !/^(module|text\/(java|type)script|application\/(java|type)script)$/i.test(type)) continue;
    const start = m.index + m[0].indexOf(">") + 1;
    for (let c = 0; c < m[2].length; c++) chars[start + c] = m[2][c];
  }
  return chars.join("");
}

// TypeScript's resolver doesn't know .astro: resolve it relative to the importer or
// through a tsconfig "paths" alias, and only to a tracked file.
function resolveAstro(spec, fromAbs) {
  const candidates = [];
  if (spec.startsWith(".")) candidates.push(path.resolve(path.dirname(fromAbs), spec));
  else {
    const base = options.baseUrl ?? options.pathsBasePath ?? (cfgPath ? path.dirname(cfgPath) : repo);
    for (const [pattern, targets] of Object.entries(options.paths ?? {})) {
      const star = pattern.indexOf("*");
      const prefix = star > -1 ? pattern.slice(0, star) : pattern;
      const suffix = star > -1 ? pattern.slice(star + 1) : "";
      if (star > -1 ? !(spec.startsWith(prefix) && spec.endsWith(suffix)) : spec !== pattern) continue;
      const middle = star > -1 ? spec.slice(prefix.length, spec.length - suffix.length) : "";
      for (const t of targets) candidates.push(path.resolve(base, t.replace("*", middle)));
    }
  }
  const hit = candidates.map(rel).find((f) => trackedSet.has(f));
  if (hit) return { kind: "internal", file: hit };
  return spec.startsWith(".") || candidates.length ? { kind: "unresolved" } : { kind: "external" };
}

function resolve(spec, fromAbs) {
  if (/\.astro$/.test(spec)) return resolveAstro(spec, fromAbs);
  const r = ts.resolveModuleName(spec, fromAbs, options, host, cache).resolvedModule;
  if (!r) {
    // node_modules may not be installed: a bare specifier that matches no
    // tsconfig path alias is an external package, not a missing project file.
    const aliased = Object.keys(options.paths ?? {}).some((p) => spec.startsWith(p.replace(/\*$/, "")));
    return spec.startsWith(".") || spec.startsWith("/") || aliased ? { kind: "unresolved" } : { kind: "external" };
  }
  // A workspace package (npm, pnpm or yarn workspaces) is reached through a
  // node_modules symlink: the compiler flags it external but resolves it to its
  // real path, a tracked file in this repo. That is an internal import.
  const real = fs.realpathSync(r.resolvedFileName);
  const file = rel(real);
  if (!real.includes(`${path.sep}node_modules${path.sep}`) && trackedSet.has(file)) return { kind: "internal", file };
  if (r.isExternalLibraryImport || r.resolvedFileName.includes("/node_modules/")) return { kind: "external" };
  return { kind: "internal", file: rel(r.resolvedFileName) };
}

for (const f of files) {
  const abs = path.join(repo, f);
  const raw = fs.readFileSync(abs, "utf8");
  const isAstro = f.endsWith(".astro");
  const text = isAstro ? astroCode(raw) : raw;
  const sf = isAstro
    ? ts.createSourceFile(abs + ".ts", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    : ts.createSourceFile(abs, text, ts.ScriptTarget.Latest, true);
  const exportsList = isAstro ? [{ name: "default", kind: "component", line: 1 }] : [];
  const directives = [];
  for (const st of sf.statements) {
    if (ts.isExpressionStatement(st) && ts.isStringLiteral(st.expression)) directives.push(st.expression.text);
    else break;
  }
  const addEdge = (spec, type, names, line) => {
    const r = resolve(spec, abs);
    if (r.kind === "external") { external[spec] = (external[spec] ?? 0) + 1; return; }
    if (r.kind === "unresolved") { unresolved.push({ from: f, spec, line }); return; }
    if (!fileSet.has(r.file)) { (outOfScope[r.file] ??= []).push(f); return; }
    edges.push({ source: f, target: r.file, type, names, line });
  };
  const lineOf = (n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const hasMod = (n, k) => (ts.getModifiers?.(n) ?? n.modifiers ?? []).some((m) => m.kind === k);

  const visit = (n) => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
      const c = n.importClause;
      const names = [];
      let typeOnly = !!c?.isTypeOnly;
      if (c?.name) names.push("default");
      if (c?.namedBindings) {
        if (ts.isNamespaceImport(c.namedBindings)) names.push("*");
        else {
          const els = c.namedBindings.elements;
          for (const e of els) names.push((e.propertyName ?? e.name).text);
          if (!typeOnly && !c.name && els.length > 0 && els.every((e) => e.isTypeOnly)) typeOnly = true;
        }
      }
      addEdge(n.moduleSpecifier.text, !c ? "side_effect_import" : typeOnly ? "type_import" : "import", names, lineOf(n));
    } else if (ts.isExportDeclaration(n)) {
      if (n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) {
        const names = n.exportClause && ts.isNamedExports(n.exportClause)
          ? n.exportClause.elements.map((e) => (e.propertyName ?? e.name).text) : ["*"];
        addEdge(n.moduleSpecifier.text, "re_export", names, lineOf(n));
      }
      if (n.exportClause && ts.isNamedExports(n.exportClause))
        for (const e of n.exportClause.elements) exportsList.push({ name: e.name.text, kind: "re-export", line: lineOf(e) });
    } else if (ts.isExportAssignment(n)) {
      exportsList.push({ name: "default", kind: "default", line: lineOf(n) });
    } else if (ts.isCallExpression(n)) {
      const isImport = n.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(n.expression) && n.expression.text === "require";
      if ((isImport || isRequire) && n.arguments.length > 0) {
        const a = n.arguments[0];
        if (ts.isStringLiteralLike(a)) addEdge(a.text, "dynamic_import", [], lineOf(n));
        else dynamic.push({ from: f, line: lineOf(n), expr: a.getText(sf).slice(0, 120) });
      }
    }
    if (n.parent === sf && hasMod(n, ts.SyntaxKind.ExportKeyword)) {
      const isDefault = hasMod(n, ts.SyntaxKind.DefaultKeyword);
      const push = (name, kind) => exportsList.push({ name: isDefault ? "default" : name, kind, line: lineOf(n) });
      if (ts.isFunctionDeclaration(n)) push(n.name?.text ?? "default", "function");
      else if (ts.isClassDeclaration(n)) push(n.name?.text ?? "default", "class");
      else if (ts.isInterfaceDeclaration(n)) push(n.name.text, "interface");
      else if (ts.isTypeAliasDeclaration(n)) push(n.name.text, "type");
      else if (ts.isEnumDeclaration(n)) push(n.name.text, "enum");
      else if (ts.isVariableStatement(n))
        for (const d of n.declarationList.declarations)
          if (ts.isIdentifier(d.name)) push(d.name.text, "const");
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  const md = readMetadata(text, sf, lineOf);
  nodes.push({ id: f, source_file: f, loc: raw.split("\n").length, hash: blob[f] ?? null, directives, exports: exportsList, ...(md ? { md } : {}) });
}

// Which test files import each graphed file directly. Structure only: an import is
// a fact the parser saw; whether the test exercises the file well is not claimed.
const coveredBy = {};
let testFileCount = 0;
if (testsRe) {
  const testFiles = tracked.filter((f) => SRC.test(f) && !f.endsWith(".d.ts") && testsRe.test(f));
  testFileCount = testFiles.length;
  for (const t of testFiles) {
    const abs = path.join(repo, t);
    const src = fs.readFileSync(abs, "utf8");
    const sf = t.endsWith(".astro")
      ? ts.createSourceFile(abs + ".ts", astroCode(src), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
      : ts.createSourceFile(abs, src, ts.ScriptTarget.Latest, true);
    const specs = new Set();
    const v = (n) => {
      if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) specs.add(n.moduleSpecifier.text);
      else if (ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === "require"))
        && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0])) specs.add(n.arguments[0].text);
      ts.forEachChild(n, v);
    };
    v(sf);
    for (const spec of specs) {
      const r = resolve(spec, abs);
      if (r.kind === "internal" && fileSet.has(r.file)) (coveredBy[r.file] ??= new Set()).add(t);
    }
  }
  for (const n of nodes) n.tests = [...(coveredBy[n.id] ?? [])].sort();
}

const head = git("rev-parse", "HEAD").trim();
// Browsable repository URL (credentials stripped), for links to a file at a commit.
let repoUrl = null;
try {
  repoUrl = git("remote", "get-url", "origin").trim()
    .replace(/^git@([^:]+):/, "https://$1/").replace(/^(https?:\/\/)[^@/]+@/, "$1").replace(/\.git$/, "");
} catch { /* no remote */ }
fs.writeFileSync(out, JSON.stringify({
  // repo_prefix: where the graphed folder sits inside its git repository ("" at the root),
  // so links to the code host point at the right path.
  meta: { extractor: "typescript " + ts.version, repo: path.basename(repo), repo_url: repoUrl, repo_prefix: git("rev-parse", "--show-prefix").trim(), commit: head, seeds,
    exclude: exclude?.source ?? null, tests: testsRe?.source ?? null, granularity: "file" },
  nodes, edges,
  diagnostics: { external_packages: external, unresolved, dynamic_unresolvable: dynamic, out_of_scope_targets: outOfScope },
}, null, 1));
console.log(JSON.stringify({
  nodes: nodes.length, edges: edges.length, exported_symbols: nodes.reduce((a, n) => a + n.exports.length, 0),
  external_packages: Object.keys(external).length, unresolved: unresolved.length,
  dynamic_unresolvable: dynamic.length, out_of_scope_targets: Object.keys(outOfScope).length,
  with_in_file_metadata: nodes.filter((n) => n.md && (n.md.summary || n.md.markers)).length,
  ...(testsRe ? { test_files: testFileCount, nodes_with_direct_tests: nodes.filter((n) => n.tests.length).length } : {}),
}, null, 1));
