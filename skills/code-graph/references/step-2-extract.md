# Step 2 — Confirm the mode and extract structure

## Contents

- [The central principle: the AST informs, the agent builds](#the-central-principle-the-ast-informs-the-agent-builds)
- [Deciding the MODE before extracting](#deciding-the-mode-before-extracting)
- [`code` mode setup](#code-mode-setup)
- [`docs` mode setup](#docs-mode-setup)
- [Running extraction](#running-extraction)
- [build.py is not required to be the renderer](#buildpy-is-not-required-to-be-the-renderer)

Extraction produces the graph's SKELETON — the nodes and the edges. It's the ONLY
layer that must never be guessed.

---

## The central principle: the AST informs, the agent builds

<CRITICAL>
"The AST informs; the agent builds." There are three stages, not two:

1. **EXTRACT** (AST: `extract-ts.mjs` or graphify) -> raw JSON of nodes + edges. This is the ONLY
   source of truth for the skeleton. The agent NEVER invents an edge. Inferring
   "module A probably imports module B because it makes sense" hallucinates
   dependencies and makes the graph unreliable at exactly the layer that is
   supposed to be verifiable. If the AST didn't extract an edge, it isn't drawn.
   A dynamic `require(variable)` that the parser can't resolve stays uncurated by
   hand — never guessed.
2. **ARRANGE + CURATE** (agent) -> see step-3-arrange.md and step-5-curation.md.
3. **SHOW** -> the viewer.
</CRITICAL>

Real lesson: keeping the AST edges is what caught a phantom node. Its edge
(`module A imports_from module B`) was still in the JSON while `module B` had
already vanished from disk. That contradiction is only detectable because the edge
came from the AST, not from the agent's memory. If the agent had generated edges
from memory, it would have kept the stale edge and gone on lying with confidence —
the graph would look complete and be wrong.

---

## Deciding the MODE before extracting

<CRITICAL>
Decide the mode WITH the human before running anything. Running the wrong mode
fails silently: `code` on a corpus without code gives an empty graph with no clear
warning, and you won't know until you've wasted the extraction.
</CRITICAL>

Confirm what the target actually contains:

```bash
find <target> -type f | grep -viE '\.(md|txt|pdf|json|ya?ml|csv)$' | head
```

| What the command shows | Mode |
|---|---|
| Real source code (`.js`, `.py`, `.ext`, ...) | `EXTRACT_MODE = 'code'` |
| Only a corpus without code (PDFs, Markdown, citation JSON, notes) | `EXTRACT_MODE = 'docs'` |

If the list comes back empty, the target is a document corpus -> `docs`. If it's
full of source files -> `code`. When it's mixed, ask the human which subsystem the
graph is for and pick the mode that matches it.

---

## `code` mode setup

Pick the extractor by language. Both run locally with no API key.

| The subsystem is... | Extractor |
|---|---|
| TypeScript / JavaScript (`.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`) and Astro (`.astro`) | `scripts/extract-ts.mjs` — bundled, uses the TypeScript compiler |
| Python (`.py`) | `scripts/extract-py.py` — bundled, uses Python's own `ast`; `"extract": { "language": "python" }` |
| Any other language | graphify (tree-sitter) — a third-party install, see below |

### TypeScript / JavaScript: the bundled extractor (default)

`scripts/extract-ts.mjs` parses each file with the TypeScript compiler and resolves
every import with the project's own `tsconfig.json` (path aliases included). It
needs only Node and the `typescript` package — the same compiler the project
already builds with — so there is no unfamiliar package to install.

```bash
command -v node >/dev/null || { echo "node is not available on PATH. Install it before continuing."; exit 1; }
```

The script looks for `typescript` in the graphed project's `node_modules`, then in
the current directory. If the project's dependencies aren't installed, install the
compiler alone in the working folder OUTSIDE the repo, pinned to the project's
version, and run the script from that folder:

```bash
mkdir -p <WORK_DIR> && cd <WORK_DIR> && npm init -y >/dev/null
npm install --ignore-scripts --no-audit --no-fund typescript@<version from the project's package.json>
```

What it produces: **one node per file** (with its exported symbols, line count and
`"use client"`/`"use server"` directives) and **one edge per import the parser
found**, typed `import`, `type_import`, `dynamic_import`, `side_effect_import` or
`re_export`, with the imported names and the line.

<IMPORTANT>
The granularity is the FILE, not the symbol. That is deliberate: a file is the unit
that gets read in Step 5, and it keeps a whole application under the ~1500-node
stop (a 400-file app is ~400 nodes, not several thousand). The exported symbols
ride along on each node as data for curation. If the human needs symbol-level
call edges inside one subsystem, that is what graphify gives — ask before
switching.
</IMPORTANT>

### Other languages: graphify (ask first)

graphify extracts the AST for 25 languages using tree-sitter. It is a third-party
PyPI package (`graphifyy`), so **ask the human before installing it** — don't
install it on your own, and don't retry if the install is refused. Offer the
alternatives instead: narrow the graph to the TS/JS part, or have the human
install it themselves.

```bash
command -v python3 >/dev/null || { echo "python3 is not available on PATH. Install it before continuing."; exit 1; }
python3 -c "import graphify" 2>/dev/null || { echo "graphify is not installed. Ask the human before running: pip install graphifyy"; exit 1; }
```

<IMPORTANT>
Don't proceed past a failed import or a missing compiler. An extraction that runs
against a half-installed parser produces a partial skeleton that looks complete —
the same failure mode as running the wrong mode.
</IMPORTANT>

---

## `docs` mode setup

No install needed — the `docs` extractor has no external dependencies.

Before extracting, confirm the corpus has explicit references between documents:
wikilinks (`[[id]]`), relative links, or relation fields in JSON (`refs`,
`cita_a`, `relates_to`). Those are the edges.

Without them, the graph comes out with no edges. That's correct, not a bug —
there's nothing to connect that wouldn't be hallucinated. A corpus of disconnected
nodes is still useful for curation; it just can't be navigated by edges. (Which
field becomes the edge, when there's more than one candidate, is decided with the
human — see step-1-planning.md.)

---

## Running extraction

This is the ONE time the AST runs. It maps the skeleton once; everything after —
arranging, curating, assembling, updating — is by hand (no build tool).

**TypeScript / JavaScript:**

```bash
node <skill>/scripts/extract-ts.mjs <REPO_ROOT> <WORK_DIR>/ast-raw.json \
  --seeds <comma-separated seed paths> \
  --exclude '<regex for noise: tests, generated code>'
```

`--seeds` are the subsystem paths from step-1-planning.md, relative to the repo
root (folders or single files). `--exclude` is the noise from step 1.5, e.g.
`(\.test\.|\.spec\.|^lib/generated/)`. Only git-tracked files are read. The
script refuses to write its output inside the graphed repo.

Add `--tests '<regex for test files>'` (e.g. `(\.test\.|\.spec\.|^e2e/|^test/)`).
Tests never become nodes; each node gets `tests`, the test files that import it
**directly**. That's a structural fact, so it belongs to the extractor: it says
nothing about how well the test exercises the file, and a file with no direct
tests may still be covered through others. Every node also gets `hash`, its git
blob hash, and the output's `meta` gets `repo_url` and `commit`, so the viewer
can link to code at the curated commit and spot stale descriptions (Step 8).

**Other languages (graphify):**

```bash
python3 -c "import graphify, json; json.dump(graphify.extract(SEED_PATHS, CACHE_DIR), open('ast-raw.json','w'))"
```

`CACHE_DIR` must be an ABSOLUTE path OUTSIDE the graphed repo (see
step-3-arrange.md — never let the cache land inside the code you're mapping).

Either way, the agent then arranges that raw JSON into `data.json` by hand
(step-3-arrange.md).

### Read the diagnostics before trusting the skeleton (`extract-ts.mjs`)

The output's `diagnostics` block says what the parser saw but did NOT turn into an
edge. Check each list — an unexplained entry is a hole in the skeleton:

| Diagnostic | What it should contain | If it contains something else |
|---|---|---|
| `external_packages` | npm packages (`next`, `react`, ...) | — these are never nodes |
| `unresolved` | only files you excluded on purpose (generated code, CSS) | a real project file here means a missing edge: fix the seeds, the exclude regex or the tsconfig path, and re-run |
| `dynamic_unresolvable` | `import(variable)` / `require(variable)` calls | never guess the target — list them for the human and leave them unconnected |
| `out_of_scope_targets` | project files imported from outside the seeds | decide with the human whether they belong in the seeds |

Also list the nodes with no edges at all. In a framework with file-based routing
(Next.js `page.tsx`, `route.ts`, `robots.ts`) entry points are loaded by the
framework, not imported, so zero consumers is normal there — they are not dead
code (see step-6-defects.md).

Report to the human, in these terms:

| Count | What it means |
|---|---|
| core nodes | The seeds — the subsystem itself |
| neighbors | The blast-radius pulled in by following edges |
| edges | The relations the AST actually found |

<CRITICAL>
More than ~1500 nodes -> STOP and review scope with the human. The graph is
capturing too much: curation becomes unviable (nobody curates 1500 nodes by hand),
and the viewer turns into a hairball nobody reads. The fix is upstream — tighten
the seeds in step-1-planning.md, not down here.
</CRITICAL>

---

## build.py is not required to be the renderer

`build.py` extracts (through graphify only — it does not call `extract-ts.mjs`) AND, by default, renders the HTML. But the renderer is not
load-bearing. When its parser, template, or cache location fight harder than they
help — a template that won't take the layout, a cache that keeps serving a stale
build — the AST has already done its job the moment the nodes and edges are in JSON.

At that point: extract nodes + edges to JSON and let the agent assemble the HTML by
hand. This is detailed in step-3-arrange.md. The curation is IDENTICAL either way —
the meaning layer doesn't care who wrote the HTML, only that the skeleton it hangs
on came from the AST and nothing was invented.

## In-file metadata

The TypeScript extractor also reads what each file says about itself into `md`: license, the `@file` summary and tags, line markers with the code line and symbol they apply to, `server-only` and Next.js route settings. See [in-file-metadata.md](in-file-metadata.md). Re-extract from the commit that carries them; the summary line reports `with_in_file_metadata`.
