# internal-package-contract

**Reusable CI checks, workflows and document generators shared by every MaverickCER package, added and kept current with one command.**

[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/MaverickCER/internal-package-contract/badge)](https://scorecard.dev/viewer/?uri=github.com/MaverickCER/internal-package-contract)

Together they are **the standard**: 64 checks, the CI and release workflows that run them, and the generators
that keep a package's documents equal to their sources. `init` adds the standard to a package. `upgrade vX.Y.Z`
moves the package to a newer release and brings every file the standard owns up to date; MIGRATING.md, shipped in
the package, lists what each release asks a package to do by hand. After that, every pull request is checked
against it.

Every MaverickCER package runs the standard, `repo-contract` included. It is for a maintainer bringing a new or
existing package under it, and for the agents working in that package.

It is published on npm as `@maverickcer/internal-package-contract`. A package installs it as a devDependency, from
npm or from a GitHub release tag.

**Contents:** [Try it](#try-it), [What a package gets](#what-a-package-gets), [Requirements](#requirements), [Security and supply chain](#security-and-supply-chain), [Part of the MaverickCER toolkit](#part-of-the-maverickcer-toolkit), [Documentation](#documentation).

## Try it

In a package whose git tree is clean:

```sh
npx @maverickcer/internal-package-contract init   # pin the standard and add what its checks need
npm run contract                                  # run every check
```

To install from GitHub instead of npm, run it from the tag and pin the tag:

```sh
npx github:MaverickCER/internal-package-contract#v<version> init --spec github:MaverickCER/internal-package-contract#v<version>
```

`npm run contract` prints one line per check. This excerpt comes from a package whose README has a stale
generated region; the failure names the command that fixes it:

<!-- Checked against a real run by test/readme-contract-output.test.ts. -->

```text
[FAIL] GeneratedRegions: [generate] stale: README.md. Run `npx internal-package-contract generate` and commit the result.
[PASS] EngineMatrix: a workflow tests the declared minimum, exactly Node.js 24.0.0 (pinned: 24.0.0).
[PASS] PromptBlocks: no document still asks its author a question.
[PASS] DocsMarkdown: Docs (markdown): 0 issues (bundled baseline rules).

3 pass, 0 warn, 0 not verified, 0 not evaluated (accepted), 0 not evaluated (no exception recorded), 1 fail, 0 skipped.
```

`init` adds what the package lacks and overwrites nothing but a shared document, and that only with `--docs`.
It changes a repository setting only with `--github`. It ends with `doctor`, which lists what is set up and the steps only a person can take.
[Adopt it](docs/adopt.md) has the details. [Quick start](docs/quick-start.md) is the same path on one page.

## What a package gets

Each promise names the gate that fails when the promise stops being true, and that gate's limit.

| Promise                                                                                                                    | Gate                                                                                                                                                                                                                                                    | Limit                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| A pull request cannot merge while a check fails                                                                            | The `contract` and `required` jobs, required by the ruleset `init --github` writes; `BranchProtection` checks that ruleset                                                                                                                              | The admin role can bypass a ruleset. A pull request narrows tests and mutation to what the change can reach                                       |
| A breaking change cannot ship under a smaller version bump                                                                 | `ApiContract` and `SurfaceContract` diff the TypeScript API, CLI help, exported JSON files and workflow inputs against the baselines of the last release. `BehaviorChanges` fails when an existing test expects something else and no changeset says so | Behavior no test covers is unseen                                                                                                                 |
| npm receives only a tree that passed `contract`, published from CI with provenance                                         | The shared `release-npm-changesets.yml` workflow                                                                                                                                                                                                        | Shape-tested; no test runs the workflow end to end                                                                                                |
| Tests that catch regressions: 80% on each of four coverage measures, zero surviving mutants without a hand-verified record | `Coverage` and `Mutation`                                                                                                                                                                                                                               | The thresholds are the same for every package. A record in `.repo-contract/exceptions/mutation.json` exempts one mutant a person verified by hand |
| Generated documents equal their sources                                                                                    | `GeneratedRegions`, `EnvContract`, `LandingPage`, and `AgentSkill` once turned on                                                                                                                                                                       | They check that a document is current, not that its prose is true                                                                                 |
| Shared workflows and configs stay equal to the pinned release                                                              | `ManagedFiles` and `PinConsistency`                                                                                                                                                                                                                     | "Equal" means the installed release, not the newest one                                                                                           |

It costs a pinned devDependency, an adoption period, three manual steps and CI time. [What it costs](docs/costs.md) has the numbers.

## Requirements

This package needs the Node.js range in its own `engines.node`. `GeneratedRegions` keeps this table equal
to `package.json`:

<!-- ipc:begin supported-versions -->

| Requirement               | Range      | Needed   |
| ------------------------- | ---------- | -------- |
| Node.js                   | `>=24`     | always   |
| `typedoc`                 | `^0.28.20` | optional |
| `typedoc-plugin-markdown` | `^4.13.1`  | optional |

<!-- ipc:end supported-versions -->

This package runs on Node.js only. Bun and Deno are not supported, and no job tests them.

`Accessibility` uses the Chrome or Chromium on the machine. With none, it downloads the Chrome for Testing build
puppeteer-core pins, checked against the SHA-256 this package recorded; `IPC_CHROME_FETCH=0` turns that off.

## Security and supply chain

<!-- ASVS:START -->

Built to OWASP ASVS 5.0 Level 1, working toward Level 3.

This covers the package's own code. Your application must meet 55 further Level 1 requirements itself: [the list](specs/asvs-host.md).

| Level | Rows | Met | Assisted | Open | Your application's duty | Not applicable |
| ----- | ---- | --- | -------- | ---- | ----------------------- | -------------- |
| 1     | 70   | 15  | 0        | 0    | 55                      | 0              |
| 2     | 183  | 31  | 0        | 3    | 149                     | 0              |
| 3     | 92   | 11  | 0        | 4    | 77                      | 0              |

Level 1: 15 of 15 applicable rows covered (100%). Level 2: 31 of 34 applicable rows covered (91.1%). Covered means met, or the app's duty with a helper, a test that checks it and a documented line.

This describes engineering practice and the mapped tests, not a certification, audit result or legal claim. The full map, with the test or document behind each row, is [specs/asvs.md](specs/asvs.md).
<!-- ASVS:END -->

[Security and supply chain](docs/security.md) has the reporting route, the dependency time frames and the Socket setup.

## Part of the MaverickCER toolkit

`@maverickcer/env-cap` governs configuration and `data-cap` governs application data: siblings that apply the same capability-ownership model. `repo-contract` and `internal-package-contract` are how they are verified. See [the toolkit overview and glossary](https://github.com/MaverickCER/internal-package-contract/blob/main/TOOLKIT.md).

## Documentation

Each page opens with who it is for and ends with a link to the page that usually follows.

- [Quick start](docs/quick-start.md): one page from install to a first passing run.
- [Adopt it](docs/adopt.md): the install, the flags, adoption mode and the git hooks.
- [What it costs](docs/costs.md): the setup, the adoption period and the time each slow check spends.
- [Why one installed standard](docs/why.md): what it replaces and what it is not.
- [Goals](docs/goals.md): what the standard is for and what it leaves to the package.
- [Compared with other tools](docs/compared.md): where it overlaps other tools and where it differs.
- [Checks](docs/checks.md): one page for every check, generated from its doc comment.
- [Check reference](docs/check-reference.md): every check in schedule order, how it runs and what blocks.
- [Naming](docs/naming.md): the rules for function, constant and option names, and how to record an exception.
- [Exceptions](docs/exceptions.md): how a package records a reason to break a rule.
- [Optional checks](docs/optional-checks.md): the checks a package turns on by name.
- [Customizing the standard](docs/customizing.md): overriding a config, changing a check, running a subset.
- [CI and the gates](docs/ci.md): where each gate runs, and the consumer workflow.
- [Releasing and versioning](docs/release.md): the release workflow, moving to a new release, stability.
- [Security and supply chain](docs/security.md): the Socket setup and the ASVS map.
- [Benchmarks](docs/benchmarks.md): what may fail a pull request, the workflows and the page.
- [Mutation testing](docs/mutation.md): memo, timeouts, shards and merged reports.
- [Generated regions](docs/generated-regions.md): `generate`, prompts and decision records.
- [Landing page](docs/landing-page.md): the content file and what the validator enforces.
- [Legal considerations and trade-offs](docs/legal-surface.md): the two doc-comment tags.
- [Agent skills](docs/agent-skills.md): the manual a package ships for agents.
- [Shared files and build helpers](docs/shared-files.md): managed copies, the environment document, re-exports.
- [README layout](docs/readme-layout.md): the layout a published package's README follows.
- [Maintaining the standard](docs/maintaining.md): change reports, consumer checks, bootstrap order, evolving.
- [Errors](docs/errors/ERRORS.md): every error code, what the reader can do and the fix; `/errors` exports them.

Also in this repository: [EXCEPTIONS.md](EXCEPTIONS.md), [TOOLKIT.md](TOOLKIT.md), [SECURITY.md](SECURITY.md) and [CONTRIBUTING.md](CONTRIBUTING.md).
