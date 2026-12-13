#!/usr/bin/env node
// One entry point for the structure steps, driven by code-graph.config.json at the
// root of the repo being graphed. The curation (what each file means) is written by
// people and agents reading the code; nothing here writes it.
//
//   node cli.mjs build [--config <path>] [--out <dir>]   extract, arrange, assemble the viewer
//   node cli.mjs check [--config <path>] [--strict]      extract, arrange, check the curation
//   node cli.mjs metadata [--config <path>] [--json] [--gaps] check the in-file metadata
//   node cli.mjs extract | arrange                       one step
//
// Config paths are relative to the config file's folder, which is taken as the repo
// root unless "repo" says otherwise. Outputs never go inside the graphed repo: they go
// to --out, or "out" in the config, or code-graph/<repo name> in the system temp folder.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const [cmd, ...args] = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i > -1 ? args[i + 1] : undefined; };
const COMMANDS = ["build", "check", "metadata", "extract", "arrange"];
if (!COMMANDS.includes(cmd)) {
  console.error(`Usage: node cli.mjs <${COMMANDS.join("|")}> [--config code-graph.config.json] [--out dir] [--strict]`);
  process.exit(2);
}

const configPath = path.resolve(flag("--config") ?? "code-graph.config.json");
if (!fs.existsSync(configPath)) {
  console.error(`No config at ${configPath}. Copy examples/notes-app/code-graph.config.json to your repo root and edit its lanes.`);
  process.exit(2);
}
const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
const base = path.dirname(configPath);
const at = (p) => (p ? path.resolve(base, p) : undefined);
const repo = at(config.repo ?? ".");
if (cmd === "metadata") {
  // Needs only the config and the repo; no outputs, so nothing is written anywhere.
  try {
    execFileSync(process.execPath, [path.join(here, "metadata.mjs"), repo, configPath,
      ...(config.controls ? ["--controls", at(config.controls)] : []),
      ...args.filter((a) => a === "--json" || a === "--gaps" || a.startsWith("--require="))], { stdio: "inherit" });
    process.exit(0);
  } catch (e) {
    process.exit(e.status ?? 1);
  }
}
const out = path.resolve(flag("--out") ?? at(config.out) ?? path.join(os.tmpdir(), "code-graph", path.basename(repo)));
if (out === repo || out.startsWith(repo + path.sep)) {
  console.error(`Outputs can't go inside the graphed repo (${out}); choose a folder outside it with --out.`);
  process.exit(2);
}
fs.mkdirSync(out, { recursive: true });
const files = { raw: path.join(out, "ast-raw.json"), structure: path.join(out, "structure.json"), html: path.join(out, "code-graph.html") };

const run = (script, argv) => execFileSync(process.execPath, [path.join(here, script), ...argv], { stdio: "inherit" });
const step = (name) => process.stdout.write(`\n— ${name}\n`);

// extract.language picks the extractor: "typescript" (default) or "python".
function extract() {
  step("extract");
  const x = config.extract ?? {};
  const common = [repo, files.raw,
    ...(x.seeds?.length ? ["--seeds", x.seeds.join(",")] : []),
    ...(x.exclude ? ["--exclude", x.exclude] : []),
    ...(x.tests ? ["--tests", x.tests] : [])];
  const language = x.language ?? "typescript";
  if (language === "python") {
    const python = process.env.PYTHON ?? "python3";
    execFileSync(python, [path.join(here, "extract-py.py"), ...common,
      ...(x.roots?.length ? ["--roots", x.roots.join(",")] : [])], { stdio: "inherit" });
  } else if (language === "typescript") run("extract-ts.mjs", common);
  else {
    console.error(`extract.language must be "typescript" or "python", not "${language}"`);
    process.exit(2);
  }
}
function arrange() {
  step("arrange");
  run("arrange.mjs", [files.raw, configPath, files.structure]);
}
// A framework is a catalog name shipped with the skill (frameworks/<name>.json) or a path.
function frameworkPath() {
  if (!config.framework) return undefined;
  const shipped = path.join(here, "..", "frameworks", `${config.framework}.json`);
  return fs.existsSync(shipped) ? shipped : at(config.framework);
}

if (cmd === "extract") extract();
if (cmd === "arrange") arrange();
if (cmd === "build") {
  extract();
  arrange();
  step("assemble");
  const curation = at(config.curation);
  const cur = curation && fs.existsSync(curation) ? curation : path.join(out, "empty-curation.json");
  if (cur !== curation) fs.writeFileSync(cur, "{}\n");
  run("assemble.mjs", [files.structure, cur, files.html,
    "--title", config.title ?? path.basename(repo), "--subtitle", config.subtitle ?? "",
    ...(frameworkPath() ? ["--framework", frameworkPath()] : []),
    ...(config.controls ? ["--controls", at(config.controls)] : [])]);
  console.log(`\nOpen ${files.html}`);
}
if (cmd === "check") {
  extract();
  arrange();
  step("check");
  if (!config.curation || !fs.existsSync(at(config.curation))) {
    console.log("No curation file yet; nothing to check.");
    process.exit(0);
  }
  try {
    run("check.mjs", [repo, at(config.curation), "--structure", files.structure,
      ...(config.controls ? ["--controls", at(config.controls)] : []),
      ...(args.includes("--strict") ? ["--strict"] : [])]);
  } catch {
    process.exit(1);
  }
}
