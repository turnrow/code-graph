# Turnrow code graph

A code graph you can trust: the TypeScript compiler maps the structure of a codebase, people and agents who have read each file write down what it means, and the result opens as one accessible web page. It shows how the code is arranged, what is risky and where exactly, which rules the code relies on, and, if you track them, which SOC 2 controls each file carries.

![The architecture view of the example notes app: files in three lanes, one selected, its risks and deliberate exception listed beside it](docs/images/architecture-light.png)

## Why curate instead of generate

A graph of imports alone often costs more to use than no graph at all: a file with 60 connections and no description sends you to open 60 files. A described file answers in three lines. Measured on real code, a curated graph used about a tenth of the context per question that an uncurated one did ([the original research](https://doi.org/10.5281/zenodo.21498564)).

So the rule that runs through everything here: **structure is extracted, meaning is read.** Scripts extract imports, tests, file hashes and the facts a file states about itself. They never write a description. A file nobody has read stays undescribed and is shown that way.

## What you get

- **Architecture view.** Files in lanes you define (shared code, entry points, features…), with every import drawn, imports that break your dependency rule marked, and filters for risks, missing tests and stale descriptions.
- **Risks view.** Every risk, most severe first, each linked to the exact line in your code host.
- **SOC 2 criteria view.** The criteria first, each with the controls you map to it and the files that carry them; criteria with no control show up as gaps. Optional: it needs a control registry you write.
- **Descriptions that notice when they go stale.** Each description records the file's hash; when the file changes, the viewer and the check say so.
- **In-file metadata.** Files can state facts about themselves (a summary, requirements, controls, `INVARIANT` and `CONVENTION` markers, deliberate `SECURITY-EXCEPTION`s). The extractor reads them, so their line numbers never drift. See [in-file metadata](skills/code-graph/references/in-file-metadata.md).
- **A check for CI.** `check` fails when a warning no longer points at its code, a risk has no severity, a control isn't in your registry, or (with `--strict`) a description is stale.

The viewer meets WCAG 2.2 AAA in light and dark themes, works on a phone first, and its interface text is localizable (English and Spanish today). CI tests every view in both themes at desktop and phone width.

| Risks, on a phone | SOC 2 criteria, dark theme |
| --- | --- |
| ![The risks view on a phone in the dark theme, a file's risks in a bottom sheet](docs/images/risks-phone-dark.png) | ![The SOC 2 criteria view in the dark theme, criterion CC6.1 selected with its two controls and four files](docs/images/soc2-dark.png) |

## Try it on the example

Requires Node.js 22 or later, git, and Chrome only for the viewer tests.

```sh
git clone https://github.com/turnrow/code-graph && cd code-graph
npm ci
npm run example        # prints the path of the built viewer; open it in a browser
npm run example:check  # checks the example's descriptions against its code
```

The example is a deliberately small notes service in [examples/notes-app](examples/notes-app): three lanes, two tests, a path alias, one import that breaks the rule, five described files with real risks in them, and four example controls.

## Use it with Claude

Add it as a Claude Code plugin:

```text
/plugin marketplace add turnrow/code-graph
/plugin install turnrow-code-graph@turnrow-code-graph
```

To give every Claude Code session in a repository the plugin, commit a `.claude/settings.json` that declares this marketplace pinned to a commit and enables the plugin (merge these keys into an existing file):

```json
{
  "extraKnownMarketplaces": {
    "turnrow-code-graph": {
      "source": { "source": "github", "repo": "turnrow/code-graph", "ref": "<full commit SHA>" }
    }
  },
  "enabledPlugins": { "turnrow-code-graph@turnrow-code-graph": true }
}
```

A full SHA as `ref` needs Claude Code v2.1.324 or later, and each person accepts the folder's trust prompt once before project settings take effect. To move to a newer version, change the SHA in one reviewed commit, together with the CI pin below.

Then ask for it: "build a code graph of the billing module", "map this subsystem before I refactor it". The skill works through eight steps with you: plan the scope and lanes together, extract, arrange, describe the files in batches you review, flag defects, verify what's on screen, and keep it current. [SKILL.md](skills/code-graph/SKILL.md) has the steps and the mistakes each one exists to prevent.

## Use the scripts directly

Put a `code-graph.config.json` at the root of the repository you want to graph (start from [the example's](examples/notes-app/code-graph.config.json)), then:

```sh
node path/to/code-graph/skills/code-graph/scripts/cli.mjs build --config code-graph.config.json
node path/to/code-graph/skills/code-graph/scripts/cli.mjs check --config code-graph.config.json --strict
```

```sh
node path/to/code-graph/skills/code-graph/scripts/cli.mjs metadata --config code-graph.config.json
```

Outputs go outside the graphed repository, to `--out` or a temp folder. The config's fields are described in [Step 3](skills/code-graph/references/step-3-arrange.md#the-config-file-and-cli); the description fields in [Step 5](skills/code-graph/references/step-5-curation.md); the in-file metadata the `metadata` command checks in [in-file-metadata.md](skills/code-graph/references/in-file-metadata.md).

Extractors, chosen by `extract.language`:
- `typescript` (default): TypeScript, JavaScript and Astro components, with the TypeScript compiler.
- `python`: Python, with Python's own `ast` module (Python 3.9 or later).

Other languages and document collections go through the older `build.py` path described in [Step 2](skills/code-graph/references/step-2-extract.md) and [docs mode](skills/code-graph/references/docs-mode.md).

## Check it in CI

A repo that keeps a code graph can call the reusable workflow, which runs `check --strict` and `metadata` with read-only permissions and no secrets:

```yaml
jobs:
  code-graph:
    uses: turnrow/code-graph/.github/workflows/check.yml@<full commit SHA>
    with:
      code-graph-ref: <the same SHA>
      # config: code-graph.config.json   (default)
      # strict: true                     (default)
      # metadata: true                   (default)
```

Pin it by **full commit SHA**, and pass the same SHA as `code-graph-ref` so the scripts it runs match the workflow. There are no release tags yet; they may be added later, and a SHA pin keeps working either way.

## About the SOC 2 view

It organizes evidence; it is not compliance advice and doesn't make anything compliant. The criteria list in [frameworks/tsc2017.json](skills/code-graph/frameworks/tsc2017.json) uses short plain-language names of our own, not the AICPA's wording. Which controls you have and what they map to is yours to decide, ideally with your auditor.

## Development

```sh
npm ci
npm test              # extractors, layout, check, metadata and assembly, against the example and fixtures
npm run test:viewer   # the built viewer in Chrome: axe at WCAG 2.2 AAA, every view, both themes, desktop and phone
```

Set `CHROME_PATH` if Chrome isn't in a usual place. `npm run test:viewer -- --screenshots <dir>` saves what it saw.

## Credits and license

This is a fork of [code-graph](https://github.com/jsnavarroc/code-graph) by Johan Sebastian Navarro Cano, whose method and eight steps are written up in *Curación Verificable de Grafos de Código Híbridos* ([10.5281/zenodo.21498564](https://doi.org/10.5281/zenodo.21498564)). Turnrow Solutions Group replaced its extractor with the TypeScript compiler and added the config-driven layout, the rebuilt viewer, the risk and SOC 2 views, in-file metadata, the check and the tests.

MIT licensed; see [LICENSE](LICENSE). Provided as is. Issues and pull requests are welcome, but a response isn't promised.
