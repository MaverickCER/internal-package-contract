# Customizing the standard

For a maintainer who must change a bundled config, one check, or the set of checks that runs.

## Overriding a bundled config

Write your own and the check picks it up (`resolveConfig` in `checks/shared.ts`). Extend the bundled one so the
baseline evolves centrally:

```js
// .dependency-cruiser.cjs
const base = require("@maverickcer/internal-package-contract/config/dependency-cruiser")
module.exports = { ...base, forbidden: [...base.forbidden /* yours */] }
```

Available: `./config/dependency-cruiser`, `./config/knip`, `./config/stryker`, `./config/commitlint`,
`./config/secretlint`, `./config/markdownlint`, plus the `./eslint`, `./prettier`, `./tsconfig` baselines. The
`eslint` baseline carries three rules of its own. The first, `ipc/no-network`, requires that nothing under `src/` loads a
network module: Node's own (`http`, `net`, `dns` and the like) or an HTTP or socket package (`axios`, `undici`, `ws`).
Nothing there may use a network global either, such as `fetch`, `WebSocket` or `navigator`, by any name it is given. Reading what sends nothing, such as
`navigator.clipboard` or `navigator.language`, is allowed. `scripts/eslint/no-network.mjs` has the lists. Type-only imports are allowed; a package's `bin/` or bundled compiler is outside the rule (`test/eslint-no-network.test.ts`).
The second, `ipc/no-documentation-import`, keeps `src/` from importing a package's documentation export
(`<package>/documentation`, `<package>/documentation.json`, or a path ending in `documentation.json`), so a
production bundle never carries every export's docs. Tests and scripts may read it
(`test/eslint-no-documentation-import.test.ts`). The third, `ipc/no-weak-hash`, refuses MD5 and SHA-1 in every file
(`test/eslint-no-weak-hash.test.ts`). The baseline also turns on ESLint's rules for plain mistakes in `src/`
(`scripts/eslint/logic-rules.mjs`).

The `SourceRules` check runs all of these over `src/` again on its own, with the rules of `./eslint-typed`, so a config that
leaves one out does not drop it. An `eslint-disable` comment with its reason is the way to excuse a line or a file.

The baseline is not type-aware, so extending it needs no tsconfig wiring. `./eslint-typed` adds the rules that need
types, for a promise that is dropped (`no-floating-promises`), used as a condition or a void callback
(`no-misused-promises`), or awaited when it is not one (`await-thenable`), and for the mistakes only a type shows, such
as a `switch` that misses a case. Add one line after the baseline:

```js
import baseline from "@maverickcer/internal-package-contract/eslint"
import { createTypedConfig } from "@maverickcer/internal-package-contract/eslint-typed"

export default [...baseline, ...createTypedConfig({ tsconfigRootDir: import.meta.dirname })]
```

It covers `src/`, `test/` and `examples/` TypeScript by default (`files` and `ignores` change that), and reads the
package's own tsconfig for each file. This repository lints itself the same way (`eslint.self.config.mjs`,
`test/eslint-typed.test.ts`).

`./config/typedoc` is the API site's baseline: extend it from your `typedoc.json` with
`"extends": ["@maverickcer/internal-package-contract/config/typedoc"]`. TypeDoc replaces a list rather than merging it, so a
`plugin` or `blockTags` of your own drops the bundled one. Copy the bundled list and add to it; `TypeDocConfig` fails when a list drops one of the other three and names the file that drops it. The bundled
`plugin` list has four plugins: `typedoc-minimatch` lets TypeDoc run with a patched minimatch
([SECURITY.md](../SECURITY.md#advisories-in-development-tools)), `typedoc-a11y-search-label` fixes the search box for the `Accessibility` check,
`typedoc-a11y-landmarks` gives every page a `main` landmark, skip links to the content and the navigation, heading
levels that do not skip, and a banner naming the package version (the baseline sets TypeDoc's `includeVersion`, which
the banner reads), and `typedoc-legal-notice` adds the notice described in
[Legal considerations and trade-offs](legal-surface.md#legal-considerations-and-trade-offs). The bundled `blockTags` list is
TypeDoc's own 42 tags plus `@error`, `@legalConsiderations` and `@tradeoffs` (`test/typedoc-config.test.ts`).

`npm` honors `overrides` only from the root project, so an override in this package's `package.json` does not reach
a consumer. The advisories a consumer's `npm audit` shows through this package's development tools are listed in
[SECURITY.md](../SECURITY.md#advisories-in-development-tools), each with whether it can be reached.

## Three ways in

Take the whole standard, a named preset, or one item. Each is a plain import, so a package can start with
one and change to another. In the examples, `environment` stands for the `spawn`, `env` and `killProcessTree`
options that `contract.ts` passes.

**The whole standard.** Every check, in schedule order:

```ts
import { defineRepoContract } from "repo-contract"
import { createStandardChecks } from "@maverickcer/internal-package-contract/checks/standard"

export default defineRepoContract({ ...environment, checks: createStandardChecks(process.env) })
```

**A named preset.** `selectPresetChecks(name, checks)` keeps the checks a preset names, in the same order, and drops a
`dependsOn` that points at a check it left out. `checks/presets.ts` holds the lists; `test/presets.test.ts`
checks each id against the real registry.

| Preset    | Keeps                                                                                                                                                                      |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| minimal   | `Format`, `Lint`, `Typecheck`, `Tests`                                                                                                                                     |
| library   | the whole standard                                                                                                                                                         |
| app       | the standard without `ApiContract` (the API baseline), `BehaviorChanges` (the changeset a changed behavior needs) and `PackedConsumer` (the install of the packed tarball) |
| docs-only | `Format`, `DocsMarkdown`, `DocsLinks`, `DocsFragments`, `Prose`, `ReadmeStructure`, `GeneratedRegions`, `LandingPage`                                                      |

```ts
import { createStandardChecks } from "@maverickcer/internal-package-contract/checks/standard"
import { selectPresetChecks } from "@maverickcer/internal-package-contract/checks/presets"

export default defineRepoContract({
  ...environment,
  checks: selectPresetChecks("app", createStandardChecks(process.env)),
})
```

An unknown preset name throws and lists the ones that exist.

**One item.** Import the check's own factory, a bundled config, or a baseline, and nothing else of the package.
A `checks/<Check>` module imports only `checks/shared.ts`, the small helper modules next to it and the scripts it
runs (`test/check-imports.test.ts`). A `config/*` entry loads with nothing else of the package
(`test/config-isolation.test.ts`).

```ts
import { createNpmScriptCheck } from "@maverickcer/internal-package-contract/checks/npm-script"
import { createProseCheck } from "@maverickcer/internal-package-contract/checks/prose"

export default defineRepoContract({
  ...environment,
  checks: {
    Build: createNpmScriptCheck({ script: "build", label: "Build" }),
    Prose: createProseCheck(),
  },
})
```

```js
// eslint.config.mjs, prettier.config.mjs, tsconfig.json
export { default } from "@maverickcer/internal-package-contract/eslint"
// prettier: export { default } from "@maverickcer/internal-package-contract/prettier"
// tsconfig: { "extends": "@maverickcer/internal-package-contract/tsconfig" }
// any tool: require("@maverickcer/internal-package-contract/config/dependency-cruiser")
```

### Replacing a check

`createStandardChecks(process.env)` returns a plain object from check id to definition. A key you assign replaces that check, and
a key you add is a check of your own; the order of the keys is the schedule, and a replacement keeps its place.
`dependsOn` in other checks names ids, so a replacement under the same id keeps every wait pointed at it.

```ts
const checks = { ...createStandardChecks(process.env), Lint: myLint } // myLint is your own check definition
```

To change one half of a check and keep the other, use `checks/parts` ([Customizing a check](#customizing-a-check)).
`addOptionalChecks` puts the optional checks before `Mutation`, which stays last (`test/check-override.test.ts`).

## Customizing a check

Every check is two halves: the **evidence** and the **policy**. The evidence is the command, its working
directory, environment, timeout and output format. The policy is what that evidence has to show. Replace the half
you need:

```ts
import { createStandardChecks } from "@maverickcer/internal-package-contract/checks/standard"
import {
  createCheckWithEvidence,
  createCheckWithPolicy,
} from "@maverickcer/internal-package-contract/checks/parts"

const checks = createStandardChecks(process.env) // the checks read variables only from what you pass
checks.Coverage = createCheckWithPolicy(checks.Coverage, myPolicy) // standard evidence, your rule
checks.Lint = createCheckWithEvidence(checks.Lint, { run: ["eslint", "--format", "json", "src"] }) // your evidence, standard rule
```

| Need                                     | Import                                                                                                                                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The whole check (evidence and policy)    | `@maverickcer/internal-package-contract/checks/<name>` (each check's own factory)                                                                                                          |
| The whole standard                       | `@maverickcer/internal-package-contract/checks/standard`                                                                                                                                   |
| Split, swap or recombine halves          | `@maverickcer/internal-package-contract/checks/parts` (`getEvidence`, `getPolicy`, `composeCheck`, `createCheckWithEvidence`, `createCheckWithPolicy`, `getAllEvidence`, `getAllPolicies`) |
| An evidence script on its own            | `@maverickcer/internal-package-contract/scripts/check-<name>.mjs` (prints one JSON envelope; never exits non-zero for a finding)                                                           |
| The per-check log hooks for your own run | `@maverickcer/internal-package-contract/logs` (`createEvidenceLogHandler`, `createVerdictLogHandler`)                                                                                      |
| The error codes and their fixes          | `@maverickcer/internal-package-contract/errors` (`IPC_ERRORS`, the catalog behind [the error pages](errors/ERRORS.md))                                                                     |
| A shared runtime module (managed copies) | `@maverickcer/internal-package-contract/runtime/<name>`                                                                                                                                    |

The `check-*.mjs` evidence scripts are exported as source files: development tools, never part of what a package
ships. The libraries behind them are internal. Each exported runtime module has a benchmark suite under
[benchmarks/](../benchmarks) (`npm run benchmark`). No CI job runs those suites, and nothing fails when a module
lacks one.

## Running a subset

```sh
npx internal-package-contract --checks Format,Lint,Typecheck,Tests
npx internal-package-contract --checks Mutation
npx internal-package-contract --skip Coverage,Crap,Mutation   # everything but the slow analyses
npx internal-package-contract --changed           # only the checks that what changed since the default branch can affect
npx internal-package-contract --json              # one machine-readable report on stdout
npx internal-package-contract --format sarif      # the report as SARIF 2.1.0 on stdout (json and junit also)
npx internal-package-contract --explain Prose     # what the check reads, when it fails and where it runs; add --json for JSON
npx internal-package-contract --logs all          # keep each check's output in reports/contract/logs/<Check>.log (all, failing, off)
npx internal-package-contract --lock-wait 5       # wait at most 5 minutes for another run in this checkout (default 30)
npx internal-package-contract --scope affected    # every check, but Tests, Mutation and Crap only for what the changes can affect
npx internal-package-contract --scope auto        # affected on a pull request, everything on a push or a release
```

One contract run at a time holds a checkout. A second run checks its arguments, then waits for the first to finish.
It prints once which process holds the lock, its command and since when. Then it runs. A lock left by a process
that has died is taken over. The wait ends after 30 minutes with what to do next; `--lock-wait <minutes>` or
`IPC_LOCK_WAIT_MINUTES` sets it. Under a slot scheduler (a job queue or a heavy-command wrapper), the waiting run
holds its slot. Take the lock outside the slot, or set a wait shorter than the slot's limit
(`scripts/run-lock.mjs`, `test/run-lock.test.ts`).

`--strict` is the default when `CI` or `GITHUB_ACTIONS` is set (`scripts/contract-run.mjs`). It turns an
unrecorded "not evaluated" result into a failure; `--no-strict` turns it off. The log mode can also be set
with `IPC_LOGS` or `"internal-package-contract": { "logs": ... }` in `package.json`. A flag wins over the
environment, which wins over the package. A log file is written as soon as a check's evidence exists and its
verdict is prepended when known.

`--explain <Check>` prints the doc comment at the top of the check's file in `checks/`: what it reads, when it fails
and passes, what an exception covers and where it runs. It exits 0. A name no comment claims exits 1 and lists the
three closest names (`scripts/contract-explain.mjs`; `test/contract-explain.test.ts`).

**A check that does not run says why.** The report lists each check a run left out, whether `--checks`, `--skip`
or `--changed` did it, with the reason and the flag or condition that runs it. The Socket scan, which waits for
every other check to pass, is listed the same way (`test/contract-skips.test.ts`).

**Colour is never the only signal.** Every result carries its label (`PASS`, `FAIL`, `SKIPPED`) in words. Colour is
off when `NO_COLOR` is set, or when the output is not a terminal; `FORCE_COLOR` turns it on
(`scripts/contract-color.mjs`; `test/contract-color.test.ts`).

**Flags that contradict each other are refused** before any check runs, with a message that says what to change: `--strict` with `--no-strict`, `--checks` with `--only` (one option under two names), a `--checks` that
names nothing, and a selection that `--skip` or `--changed` leaves empty. A run that checks nothing never passes
(`scripts/contract-args.mjs`; `test/contract-args.test.ts`). An unknown key in the
`"internal-package-contract"` block of `package.json` is refused the same way, naming the keys the standard
reads (`scripts/contract-options.mjs`).

**Narrowing a run.** `--changed` chooses checks; `--scope` narrows the work inside the checks that scale with the
code (`scripts/affected-scope.mjs`; `test/affected-scope.test.ts`). With `--scope affected`, `repo-contract`'s
affected analysis finds which test files and sources the changes can reach. Then `Tests` runs only those files,
`Mutation` mutates only those sources, and `Crap` weighs only their functions. `Coverage` is a package-wide
aggregate, so a narrowed run reports it as a warning. Anything the analysis cannot place makes the run full: a
lockfile, a tool config, a module that does not parse, a dynamic `import()`, git failing. `--scope auto` narrows
on a pull request and runs everything on a push to the default branch or a release; `CI_FULL=1` forces
everything. The scope is printed first and written to `reports/contract/scope.json`; `--base <ref>` chooses the
comparison (the upstream branch, then `origin/main`). Limit: the set to mutate is built from changed files. A
change outside `src/` that maps to a source is therefore mutated as that source (known follow-up).

The logs are written by two hooks that ship with `repo-contract` and are re-exported here under verb-first names:

```ts
import { runRepoContract } from "repo-contract"
import {
  createEvidenceLogHandler,
  createVerdictLogHandler,
} from "@maverickcer/internal-package-contract/logs"

await runRepoContract(config, {
  onEvidence: createEvidenceLogHandler(), // the raw output, the moment a check's evidence exists
  onVerdict: createVerdictLogHandler(), // the verdict, at the top of the same file
})
```

Both take the same options (`cwd`, `directory`, `mode`, `onProblem`). Writes happen in the background in order;
`await createRepoContractLogs(options).flush()` before reading the logs or ending the process.

### The report and its formats

Every run writes `reports/contract/`, so a person, an editor and a CI system each read the result in the form they
use. `--format <name>` prints one of the documents on stdout and nothing else. `--json` is `--format json`. A name
other than `json`, `sarif` or `junit`, and `--json` with another format, are refused before any check runs
(`scripts/contract-options.mjs`).

| File            | Holds                                                         | Printed by                |
| --------------- | ------------------------------------------------------------- | ------------------------- |
| `report.json`   | the verdict, each check's class and time, the exceptions      | `--json`, `--format json` |
| `report.sarif`  | SARIF 2.1.0, for code scanning and editors                    | `--format sarif`          |
| `junit.xml`     | JUnit XML, for CI systems that render test reports            | `--format junit`          |
| `evidence.json` | what each check ran                                           | not printed               |
| `summary.md`    | the same as Markdown; a CI run appends it to the step summary | not printed               |

**Classes** (`scripts/contract-report.mjs`; `test/contract-report.test.ts`). Each check in `report.json` has a class,
and the summary line counts each: `pass`; `fail`; `warn`, a finding that does not block; `unverified`, the check
looked but an outside service did not answer; `not-evaluated`, the check could not run here and an exception record
accepts that; `unexcepted`, it could not run here and nothing records why; and `skipped`. An `unverified` result
never fails the run, under `--strict` included. In a release run (`IPC_RELEASE=1`) the check fails instead, so nothing
is published on an answer nobody got. Only `SiblingRanges` (code `registry-unreachable`) and `DocsLinks` (codes
`rate-limited` and `own-repository`) return it, and `test/unverified.test.ts` fails on any other check or code (`checks/unverified.ts`).

**SARIF** (`scripts/contract-sarif.mjs`; `test/contract-sarif.test.ts`). The log has one run. Each check that
failed, or whose result is degraded, is a result at level `error`: a finding that does not block, or a "not
evaluated" result no exception covers. A pass, a skip, a "not verified" result and an accepted "not evaluated" add none. `ruleId` is the
check's name and the message is the first line of its rationale. When the rationale names `path:line` or
`path:line:column` for a source or document file, the result carries that location relative to the repository
root, every one of them. GitHub shows at most 100 locations of a result, so a check that names more becomes
several results of up to 100 places each, and each message says which places it holds. The test validates the log against the official OASIS schema in
`template/standards/`. No workflow here uploads the file to code scanning. Give `reports/contract/report.sarif` to
`github/codeql-action/upload-sarif` in your own workflow.

**JUnit** (`scripts/contract-junit.mjs`; `test/contract-junit.test.ts`). The document has one `testsuite` and one
`testcase` per check, named for the check, with its time in seconds. A failing check has a `failure` element
holding the whole rationale. A skipped check has `skipped`, and so has a "not verified" one, under `--strict` too. So has a check that could not run here, unless `--strict`
is on, where the run fails for it and the check has a `failure`. A passing check, and a finding that does not
block, have no child element apart from the rationale in `system-out`. Characters XML 1.0 cannot carry are written
as U+FFFD, and `<`, `>`, `&` and quotes are escaped, so a hostile rationale never makes the file unreadable.

**JSON Schemas** (`schemas/`; `test/schemas.test.ts`). Each file the standard reads has a JSON Schema 2020-12
file, shipped with the package as `@maverickcer/internal-package-contract/schemas/<file>`. The ids are relative, so point an
editor at the file with its own settings, such as VS Code's `json.schemas`. A `$schema` key inside the data file is
not allowed where the parser refuses an unknown key, and is dropped where the standard rewrites the file.

| Data file                                       | Schema                                  |
| ----------------------------------------------- | --------------------------------------- |
| `.repo-contract/exceptions/<registry>.json`     | `exceptions-<registry>.schema.json`     |
| `.repo-contract/built-chunks.json`              | `built-chunks.schema.json`              |
| `.repo-contract/dev-advisories.json`            | `dev-advisories.schema.json`            |
| `.repo-contract/declined-updates.json`          | `declined-updates.schema.json`          |
| `.repo-contract/adoption.json`                  | `adoption.schema.json`                  |
| `.repo-contract/surface-contract/baseline.json` | `surface-contract-baseline.schema.json` |

The registries are `benchmark-complexity`, `code-scanning`, `coderabbit`, `dist-urls`, `environment`,
`managed-files`, `mutation`, `security-deps`, `skipped-tests`, `socket` and `suppressions`. The test checks every
example of each file in this repository and in `test/fixtures/schemas/` against its schema. It also checks that the
schema's keys and required keys match what the parser demands. A schema can be looser than the parser on a check
made in code, such as a real calendar day. It never accepts a file the parser refuses for a missing or unknown key.

**Next:** [CI](ci.md).
