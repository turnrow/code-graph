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

## Proposing it for a repo

Don't add tags to someone's code unasked. When a repo has no such convention and the graph is meant to last, offer it: a short spec in the repo (what each tag means and what checks it), a check script in CI, and the tags applied to the files already described, as one comment-only pull request. Prove it is comment-only (compare the files' comment-stripped ASTs with the base branch) and run the repo's own checks.

Keep the vocabulary small. A tag earns its place only if something checks it or a person reading that file needs it there. Risks, severity, test coverage, review status and AI authorship (per commit, not per file) stay out of the code.

## When the files gain metadata

1. Re-extract from the branch or commit that has the tags.
2. Remove from the curation what the files now say: summary, refs the tags cover, controls, conventions and protected safeguards turned into markers. One home per fact; never keep both.
3. Re-anchor every remaining `line` with a diff-based map from the old file to the new one (`difflib` opcodes over the two line lists), not by searching for the line's text: short lines such as `/**` repeat. Update line numbers quoted inside warning texts with the same map, once.
4. If the change was comment-only and verified, restamp `curated_commit` and `curated_hash`; otherwise the files are stale and get re-read.
