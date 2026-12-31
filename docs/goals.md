# Goals and how they are measured

For a maintainer deciding whether the standard is working, and what to change next.

A goal without a measurement is a wish, so each goal below names how it is measured, its baseline with the date
read, and its target. A blank baseline means nobody has measured it yet. It never holds a guess.

| Goal                                     | How it is measured                                                                                                         | Baseline                                                                 | Target                             |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------- |
| Checks in the standard                   | `benchmarks/metrics/collect.mjs` counts the entries of `checks/standard.ts` and `checks/optional.ts`; weekly               | 59 standard, 4 optional (2026-12-23)                                     | Grows only with a reason           |
| Exceptions in force                      | The same script counts the records in `.repo-contract/exceptions/*.json` of this repository; weekly                        | 0 (2026-12-23)                                                           | Falling release over release       |
| First-try CI rate                        | Share of pull requests whose first `CI` run was green, over 90 days, in the four repositories, from the GitHub API; weekly | 6 of 38 pull requests, 15.8% (2026-12-23); per repository in the details | 90%                                |
| Adoption                                 | Download counts of GitHub release assets, summed per repository; weekly npm downloads once the package is on npm           | 0 release asset downloads in the four repositories (2026-12-23)          | Rising                             |
| Commands to adopt in an existing package | Count the commands in the adopt guide's one block: `init`, plus the one that installs                                      |                                                                          | 1 plus 1                           |
| Commands to move to a new release        | Count the commands in the release guide: `upgrade vX.Y.Z`                                                                  |                                                                          | 1                                  |
| Time to first green contract run         | A scripted run in an empty directory from `init` to a passing `contract`, timed in a CI job                                |                                                                          | Under 10 minutes on a CI runner    |
| Local contract duration                  | The `contract` run on one reference machine, warm and cold, and on a CI runner; kept in `benchmarks/`                      |                                                                          | No regression over 10% per release |
| Checks that warn                         | `contract` output of a consumer: the `warn` count                                                                          |                                                                          | 0                                  |
| Rubric mean                              | The scores in the pre-commit-review stamps of a release, per dimension                                                     |                                                                          | Every dimension 9 or above         |
| Docs reach                               | Landing-page visits and the click-through to the quick start, from the host's own analytics, with no third-party tracker   |                                                                          | Rising                             |

The weekly job `.github/workflows/metrics.yml` runs `benchmarks/metrics/run-metrics.mjs` and appends one line to
`benchmarks/history/metrics.jsonl`, through a pull request that merges when CI is green. A source the job cannot read
becomes an `error` sentence in the line, never a number. Rows with a blank baseline are not in that line yet: they
need a run that takes minutes or a person's account, so the owner records the first figure and the method beside it.

<details>
<summary>First-try CI rate per repository, and what the figure leaves out</summary>

Read on 2026-12-23 for pull requests whose first `CI` run started on or after 2026-09-24.

| Repository                | Pull requests | Green first | Rate  |
| ------------------------- | ------------- | ----------- | ----- |
| internal-package-contract | 14            | 3           | 21.4% |
| repo-contract             | 9             | 1           | 11.1% |
| env-cap                   | 8             | 2           | 25%   |
| data-cap                  | 7             | 0           | 0%    |

The figure comes from the runs the GitHub API lists, one per pull request: the earliest run of the workflow named
`CI`. A run in progress, cancelled or skipped is left out. The API shows the latest attempt of a run, so a run that
failed and was re-run green counts as green: the figure can overstate. A run from a fork carries no pull request and
is left out.

</details>

<details>
<summary>Checks, exceptions and downloads: what each count means</summary>

- A check counts once in `checks/standard.ts` or `checks/optional.ts`, however many options it has.
- An exception record counts once. Records carry no creation date, so a median age is not measured; a record
  format with a date would measure it.
- Release downloads count assets attached to GitHub releases. Installing from a git tag counts nothing, so the figure
  is a floor.

</details>

**Next:** [Compared with other tools](compared.md).
