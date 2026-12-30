# Maintaining the standard

For a contributor who changes the standard itself and must not break the packages that depend on it.

## Describing a change once

`internal-package-contract report` reads the evidence a package already holds and writes the pull-request
account as Markdown (`test/change-report.test.ts`). The account covers:

- what changed, by area;
- each new changeset with its bump;
- the decision records added;
- the exceptions recorded or retired;
- the dependencies moved;
- what each check said in the last contract run;
- what the last contract run said about the public API and the command-line surface, in the checks' own words;
- how each benchmark median moved against the base, with the run's spread, and how each bundle size moved against
  its budget;
- which files the standard manages the change touches.

It ends with what no local run can see: CodeRabbit's review, GitHub's settings, the benchmark job, and the CI
jobs the contract does not run. None of those is assumed to have passed. Nothing in the account is written by
hand. `report --base <ref>` measures against another ref (default `origin/main`); `--out <file>` writes it. Run
the contract first, or the report says that it has not been run.

`report --comment --pr <number>` puts it on the pull request as one comment, found again by a marker line and
updated in place, never posted twice. `--repo <owner/repo>` names the repository when `origin` does not, and
`--dry-run` prints the request and sends nothing (`test/change-report-sections.test.ts`).

## Changing the standard without breaking what depends on it

`internal-package-contract verify-consumers <checkout>...` names every consumer check that got worse under this
version of the standard (`test/verify-consumers.test.ts`). It runs each consumer's fast offline checks twice, in
throwaway copies: once with the standard the package has installed and once with this one. A check that fails
both ways is not blamed on the change; the checkout is never touched. The network and service checks, coverage,
CRAP and mutation are not run; `--skip a,b` leaves out more and `--keep` keeps the copies. It also says where an
install would add its own copy of a package the standard depends on. It runs on demand only, never in CI:
running it on every pull request needs a token that can read the four repositories.

## Bootstrap order

This package depends at runtime on the published `repo-contract`, at the range its `package.json` names: every
check is a `repo-contract` check. `repo-contract` declares this package as a development dependency
(`@maverickcer/internal-package-contract@^<version>`) and consumes its API-contract engine and benchmark kit.
Neither needs the other's unreleased code, because `repo-contract`'s self-contract runs against its own fresh
`dist/` while this package resolves the published one. The upgrade order for a breaking `repo-contract` change:

1. publish the new `repo-contract`;
2. bump this package's `repo-contract` dependency and release it (a new tag);
3. re-pin `repo-contract`'s own devDependency on this package to that tag.

The rationale is [`repo-contract` ADR 0018](https://github.com/MaverickCER/repo-contract/blob/main/specs/decisions/0018-ecosystem-bootstrap-cycle-and-package-names.md).

## Evolving the standard

This package is the middle layer of the model in
[repo-contract ADR 0010](https://github.com/MaverickCER/repo-contract/blob/main/specs/decisions/0010-review-driven-contracts-and-shared-internal-system-contracts.md):

| Layer                           | Owns                                       | Answers                                     |
| ------------------------------- | ------------------------------------------ | ------------------------------------------- |
| `repo-contract`                 | execution, evidence, policy mechanism      | How is a requirement turned into a verdict? |
| **`internal-package-contract`** | the standard for a publishable package     | What must every package keep satisfying?    |
| `env-cap`, `data-cap`, ...      | package-specific checks and implementation | What else does this one package require?    |

A review finding becomes a new check here only when it exposes a repeatable error class that affects packages
and can be detected mechanically. One-off fixes stay in the package that found them.

**Next:** [README](../README.md).
