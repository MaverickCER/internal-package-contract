# What it costs

For a maintainer deciding whether to adopt the standard, who wants the time, setup and CI cost first.

- **A pinned devDependency.** `@maverickcer/internal-package-contract@^<version>` from npm, run on Node.js 24 or later. The scaffolded `sync-internal-package-contract.yml` runs `upgrade` daily and opens a pull request for each
  new release, with the regenerated documents in it.
- **An adoption period.** An existing package starts in adoption mode: every check reports, and only the
  checks you promote fail the run. After 90 days `AdoptionMode` fails until `promote --all` ends the mode.
- **Three manual steps.** npm's trusted publisher, the repository's settings and secrets, and the review apps.
  `doctor` lists each with the values to enter.
- **CI time.** Every push to `main` runs every check, including the slow analyses (`Coverage`, `Crap`,
  `Mutation`). In CI, `Mutation` runs every mutant each time. A local run can reuse a clean run of the same
  tree ([Mutation testing](mutation.md#mutation-testing); `IPC_MUTATION_MEMO=0` turns that off).

The checks that take the most time or memory, and what limits each:

| Check            | What it spends                                                    | Its limit                                                                          | To spend less                                |
| ---------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------- |
| `Tests`          | The package's own test run, with coverage; `Coverage` reads it    | The package's vitest configuration                                                 | `--scope affected`                           |
| `Mutation`       | The tests that cover each changed copy of the code, once per copy | One mutant at a time; at most 5 timeouts re-run alone                              | `IPC_MUTATION_SHARD=i/n`, `--scope affected` |
| `Accessibility`  | A Chrome for each page it scans                                   | Every top-level and section page, one API page per kind, 4 at a time               | `--skip Accessibility`                       |
| `DocsLinks`      | One request for each external link                                | 30 s a request, 4 at once, 3 retries; stopped after 30 minutes                     | `--skip DocsLinks`                           |
| `CodeScanning`   | One GitHub API request for each 100 alerts                        | At most 1000 pages by default, which fails; stopped after 15 minutes               | `--skip CodeScanning`                        |
| `QuickStart`     | A packed install and the README's commands                        | 300 s for the commands, 120 s for packing                                          | Off unless named                             |
| `Crap`           | One crap4ts pass over the coverage that `Tests` wrote             | The `.ts`, `.tsx`, `.js` and `.jsx` functions in `src/`, or only the affected ones | `--scope affected`                           |
| `SecuritySocket` | One `npm view` and one Socket score for the package               | 3 retries when rate limited; a 24 h cache; stopped after 30 minutes                | `--skip SecuritySocket`                      |
| `PackedConsumer` | A packed tarball installed into an empty project                  | Install scripts off; stopped after 15 minutes                                      | `--skip PackedConsumer`                      |
| `CodeRabbit`     | One review of the working diff                                    | 10 minutes; not run in CI                                                          | `--skip CodeRabbit`                          |

Every check that calls another service has a time limit; SECURITY.md lists them. Checks run side by side, up to
one for each processor; `Build`, `Tests` and `Mutation` run alone. The pre-push hook leaves out `Coverage`, `Crap`
and `Mutation`. [Running a subset](customizing.md#running-a-subset) has every way to narrow a run.

**Next:** [Checks](checks.md).
