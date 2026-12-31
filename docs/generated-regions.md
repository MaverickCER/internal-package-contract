# Generated regions, prompts and decision records

For a maintainer who keeps derivable facts in documents current with `generate`.

A document marks a derivable fact as a generated region, and `internal-package-contract generate` writes it:

```md
<!-- ipc:begin entry-points -->
<!-- ipc:end entry-points -->
```

`entry-points` is the public API map: one row per entry point `package.json` exports, with the source folder,
runtime constraint, stability tier and purpose from `docs/surface.json`:

```json
{
  "entries": {
    ".": {
      "source": "src/",
      "environment": "isomorphic, zero deps",
      "tier": "Stable",
      "purpose": "What a reader gets from this entry point."
    }
  }
}
```

Two more regions read the same file. `dependencies` states what installing the package adds, read from
`package.json` itself. The reason for each comes from `"dependencies"` in `docs/surface.json`. A dependency
without a reason, or a reason for a package that is not declared, fails generation. `standards` lists the
standard-format documents the package generates, one row per entry in `"standards"`. Generation fails when the
cited test file does not exist (`test/generate-standards.test.ts`). It checks that the file exists, not that it
validates the format.

Three regions read only the package's own files and need no `docs/surface.json`. `action-inputs` lists the inputs
of the root `action.yml`: name, whether required, default, and the first sentence of the description.
`review-checklist` is the sixteen review questions of `CODE_REVIEW.md`, each with the checks that answer it
(`scripts/review/rubric.mjs`, `test/review-checklist.test.ts`). `supported-versions` lists `engines.node` and each peer dependency, marked optional where
`peerDependenciesMeta` says so (`test/generate-new-regions.test.ts`).

`works-with` lists the sibling packages a package works with, from a catalog IPC ships and the package's own
`"internal-package-contract": { "ecosystem": { "summary": "<one line>", "bridges": ["./env", "./data-cap"] } }`.
A bridge path names its sibling by any path segment; a package with no bridges lists every sibling. Each line gives
the link, the package name and the import path (`test/generate-works-with.test.ts`).

A package that has a `CITATION.cff` has it written from `package.json` by `generate` (Citation File Format 1.2.0:
title, version, repository-code, license, authors; no `date-released`), and `GeneratedRegions` fails while it is
stale. `init` scaffolds the file; delete it to turn the check off (`test/generate-citation.test.ts`).

A package that has an `llms.txt` has it written from `package.json` and the README by `generate`. The file
follows the llms.txt proposal, version 2.1 (<https://llmstxt.org/>), a community proposal and not a standard: the
package name as the title, the description as a quote, then each README section that is a list of links, with
relative links made into full URLs in the repository. `generate --check` prints the lines it would change, so a
package that wrote its own llms.txt sees the difference before it runs `generate`. Create an empty `llms.txt` to
turn it on and delete it to turn it off (`test/generate-llms.test.ts`).

```json
{
  "dependencies": { "@typescript/typescript6": "The compiler the build entry parses with." },
  "standards": [
    {
      "document": "Findings",
      "standard": "OASIS SARIF 2.1.0",
      "producedBy": "`buildSarifLog`",
      "checkedAgainst": "The official OASIS schema",
      "test": "test/build/sarif.test.ts",
      "limits": "Not wired to the CLI."
    }
  ]
}
```

`generate` rewrites only what is between the markers and changes nothing on a second run. `generate --check`
writes nothing. `GeneratedRegions` runs it and fails on:

- a stale region;
- markers that are missing, repeated or out of order;
- a source that disagrees with `exports`.

Only the documents listed in `scripts/generate/documents.mjs` are read. `add export <name>` adds a new entry
point to `docs/surface.json` as `Experimental` with a `TODO:` purpose.

A scaffold asks for what only its author knows with `<!-- ipc:prompt: ... -->` (or a `TODO:` value in
`docs/surface.json`). `PromptBlocks` warns while any is left and fails under `IPC_RELEASE=1`, which the release
`build` job sets. It checks that a question is gone, never that the answer is good.

`internal-package-contract new adr "<title>"` starts a decision record in `specs/decisions` (or `docs/decisions`,
`docs/adr`) with the next number and the sections every record has.

**Next:** [Customizing](customizing.md).
