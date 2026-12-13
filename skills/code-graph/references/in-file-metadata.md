# In-file metadata

Some of what a code graph says about a file is better said by the file itself: it changes when the file changes, a reviewer sees it in the same diff, and an agent reads it the moment it opens the file. The extractor reads these statements as structure; the viewer shows them labelled "in the code" and lets them win over curation. Curation keeps only what doesn't belong in the code.

**The test for moving a fact into the file:** does it describe the file in a way that changes only when the file changes? If it depends on other files (what breaks downstream, which alert would notice) or is a judgment about the code (a risk, its severity), it stays in the curation.

## What the extractor reads (`md` on each node)

| In the file | Read as | Viewer |
| --- | --- | --- |
| `// SPDX-License-Identifier: <id>` in the first lines | `license` | Facts line in the panel |
| First `/** … */` block containing `@file <summary>` | `summary` | Replaces the curated summary (cards, tooltip, panel) |
| `@req <ID>, …` and `@adr <NNN>, …` in that block | `req`, `adr` | Merged into References |
| `@control <ID> <role>` | `controls` | Replaces curated controls; drives the criteria view |
| `@boundary public\|authenticated\|agent\|internal` | `boundary` | Facts line |
| `@a11y-pattern <APG name>` | `a11y_pattern` | Facts line |
| `// INVARIANT:` / `// CONVENTION:` / `// SECURITY-EXCEPTION:` / `// A11Y-EXCEPTION:` / `// I18N-EXEMPT:` line markers | `markers`: marker, text (continuation lines start `//` + 3 spaces), the marker's line, the code `line` it applies to and the `symbol` declared there | Warnings of kind `invariant` ("Protected"), `convention`, `exception` ("Deliberate exceptions"), linked to the line at the extracted commit |
| `import "server-only"` | `server_only` | Facts line |
| Exported Next.js route settings with literal values (`dynamic`, `revalidate`, `runtime`, `maxDuration`, …) | `route` | Facts line |

A marker applies to the next line of code, so its line number is extracted, never hand-maintained. That removes the most common curation error: a `where`/`line` that drifted.

## The tags, precisely

`node cli.mjs metadata` checks everything below. A repo's `CODE-METADATA.md` points here and says which rules it turns on.

### File header

License lines, then one `@file` block, then code:

```ts
// SPDX-FileCopyrightText: 2026 Example Co
// SPDX-License-Identifier: MIT

/**
 * @file The one database client every query goes through, with the owner guard
 * built in.
 *
 * @req NOTE-01
 * @control EX-ISO-01 enforces
 */
```

| Tag | Meaning | Checked |
| --- | --- | --- |
| `SPDX-FileCopyrightText` / `SPDX-License-Identifier` | Copyright and license in the [REUSE](https://reuse.software/spec/) form, within the first six lines. | The identifier is in `metadata.licenses` if the repo lists them; with `"copyright": true`, the copyright line is present too. |
| `@file <summary>` | One or two sentences on what the file is for. Not its name restated. | Present, not empty, the only `@file` block, before any code. |
| `@req <ID>[, <ID>…]` | Requirements the file implements. | Every ID is in `metadata.requirements`. Off (and an error if used) when not configured. |
| `@adr <NNN>[, <NNN>…]` | Decisions the file follows. | Every ID is in `metadata.adrs`. Off when not configured. |
| `@control <ID> <role>` | A control in the repo's registry (`controls` in the config). Roles: `implements`, `enforces`, `evidences`, `depends-on`. One tag per control. | The control exists, the role is valid, and every control not marked `"noncode": true` has a file. Off when there is no registry, or with `"controls": false` for a registry used only by the curation. |
| `@boundary <kind>` | Who can reach an entry point: `public`, `authenticated`, `agent` (a bearer token for an automated client), `internal`. | The value is valid; with `require: ["boundary"]`, every entry point has one. |
| `@a11y-pattern <name>` | The [WAI-ARIA APG](https://www.w3.org/WAI/ARIA/apg/patterns/) pattern an interactive component follows. | The value is an APG pattern name. |

`@req`, `@control`, `@boundary` and `@a11y-pattern` outside the `@file` block are errors: they would otherwise be silently ignored.

**Entry points** are files whose path matches `metadata.entries`, plus any file that starts with `"use server"` once its leading comments are skipped (set `"useServer": false` to turn that off).

### Line markers

A marker is a line comment that applies to the next line of code; continue it on lines that start with `//` and three spaces. `INVARIANT` (a safeguard that must survive refactoring), `CONVENTION` (a rule nothing enforces), `SECURITY-EXCEPTION: <why> (<ref>)`, `A11Y-EXCEPTION: <why>` (a deliberate departure from WCAG 2.2 AAA), `I18N-EXEMPT: <why>` (text deliberately not translated). The check counts each kind, flags near-misses such as `SECURITYEXCEPTION`, empty text, and a marker with no code after it.

### Data classification (Prisma)

With `metadata.prisma` set to the schema path, `///` comments on models and fields carry three tags. A model's tags are the default for its fields; a field's tags override them. Relation fields (whose type is another model) are skipped: only stored columns are classified.

- `@class <public|internal|confidential|restricted> [personal]`: sensitivity, plus `personal` when the data identifies or relates to a person.
- `@retention <policy>`: how long it is kept: a requirement ID, a setting, `until <event>`, or `indefinite` when nothing ever deletes it. Say what the code does today, not what it should.
- `@erase <how>`: how it is removed when the person it is about asks: a requirement ID whose flow erases it, `cascade` when such a flow deletes its parent, `expiry` when it lasts minutes and is swept, or `kept <reason>` when it is deliberately retained (an append-only security or legal record). Several can be listed, separated by commas.

The check validates the values and reports, per model (or per field when the field has its own tags): `personal` data with no `@erase` (no one can have it removed), `personal` data kept `indefinite`ly, data deliberately kept, and `confidential` or higher with no `@retention`. `--gaps` lists the first two by name. `require: ["class"]` makes an unclassified model an error.

### Config

```json
"metadata": {
  "spec": "docs/CODE-METADATA.md",
  "files": ["*.ts", "*.tsx", "*.mjs"],
  "ignore": "^(node_modules|dist)/",
  "scope": "^(src|app)/",
  "licenses": ["MIT"],
  "copyright": true,
  "controls": true,
  "require": ["spdx", "file", "boundary", "class"],
  "requirements": { "file": "docs/REQUIREMENTS.md", "pattern": "^\\|\\s*([A-Z]+-\\d+)\\s*\\|" },
  "adrs": { "file": "docs/ARCHITECTURE.md", "pattern": "^\\|\\s*ADR-(\\d{3})", "dir": "docs/adr", "dirPattern": "^(\\d{3})-" },
  "entries": "^app/.*/route\\.tsx?$",
  "useServer": true,
  "prisma": "prisma/schema.prisma"
}
```

Every key is optional. `files` are `git ls-files` pathspecs (default `*.ts *.tsx *.js *.mjs`); `ignore` and `scope` are regular expressions on the repo-relative path; `pattern` must capture the ID in its first group. `require` can also be passed as `--require=spdx,file` to try a stricter rule before committing to it. `--json` prints the findings and every tagged file.

## Proposing it for a repo

Don't add tags to someone's code unasked. When a repo has no such convention and the graph is meant to last, offer it: a short `CODE-METADATA.md` in the repo that points here and lists the rules it turns on, `cli.mjs metadata` in CI, and the tags applied to the files already described, as one comment-only pull request. Prove it is comment-only (compare the files' comment-stripped ASTs with the base branch) and run the repo's own checks.

Keep the vocabulary small. A tag earns its place only if something checks it or a person reading that file needs it there. Risks, severity, test coverage, review status and AI authorship (per commit, not per file) stay out of the code.

## When the files gain metadata

1. Re-extract from the branch or commit that has the tags.
2. Remove from the curation what the files now say: summary, refs the tags cover, controls, conventions and protected safeguards turned into markers. One home per fact; never keep both.
3. Re-anchor every remaining `line` with a diff-based map from the old file to the new one (`difflib` opcodes over the two line lists), not by searching for the line's text: short lines such as `/**` repeat. Update line numbers quoted inside warning texts with the same map, once.
4. If the change was comment-only and verified, restamp `curated_commit` and `curated_hash`; otherwise the files are stale and get re-read.
