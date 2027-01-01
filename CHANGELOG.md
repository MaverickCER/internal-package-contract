# internal-package-contract

## 0.22.1

### Patch Changes

- d56f19d: A contract run no longer deletes the `.stryker-tmp` sandbox of a mutation run that was already going in the same
  folder, so checking one thing while mutation runs no longer stops it.
- d56f19d: `DocumentedImports` leaves out an import whose subpath is a placeholder in angle brackets, such as
  `your-package/<subpath>`.
- d56f19d: `node-floor` finds the packed tarball in the folder it packed to, so a package whose own scripts print while it packs
  no longer stops the command with a JSON error.
- d56f19d: `Prose` skips secretlint's disable and enable comments, whose rule list ends at a double hyphen, and does not judge the
  words inside a web address.
- d56f19d: `ipc/no-network` allows reading what `navigator` holds that sends nothing, such as `navigator.clipboard`,
  `navigator.language` and `navigator.globalPrivacyControl`. It reports every other member, one it cannot read, and
  `navigator` passed on, exported or taken out by a rest element.
- d56f19d: `SecuritySecrets`: a package with its own `.secretlintrc.json` keeps what the bundled rules allow, so the sample key AWS
  publishes no longer turns into a finding when the package adds a rule of its own.
- d56f19d: Every job the scaffolded workflows run themselves sets `timeout-minutes`, so a hung step cannot hold a runner for six
  hours. The `contract` job gets 240 minutes. The shared release and pin-sync workflows they call set none, since those
  run a package's own `verify` script and wait for its checks.

## 0.22.0

### Minor Changes

- bca3665: The verified actionlint runner is a public entry point, `@maverickcer/internal-package-contract/actionlint`: run it,
  or call `runActionlint(env, args)`, to lint workflows the `GithubActions` check does not read. The arguments go to actionlint
  unchanged, its exit code comes back, and the binary's SHA-256 is checked against the pinned one before every run.
- bca3665: `GithubActions` runs actionlint 1.7.12 from its GitHub release, verified: the archive's SHA-256 is checked against
  the release's checksums file before it is unpacked, and the binary's before every run. A mismatch fails the check and
  nothing is run. It replaces the `github-actionlint` wrapper, which ran the binary it downloaded unchecked and brought
  `tar` 7 and `adm-zip` 0.5 to every consumer; `tar` 8 and `adm-zip` 0.6.1 unpack the archive. The run script gets only
  what the check hands on from the env the consumer passes (`createGithubActionsCheck(env)`): `PATH` and system folders,
  `ACTIONLINT_BIN`, `IPC_ACTIONLINT_CACHE`, and the proxy variables, which Node's fetch honors. The `init` scaffold adds
  no `adm-zip` override.
- bca3665: `AmbientCapabilities` reads a needle built from literal pieces as the needle: `"process" + ".env"`, template parts,
  `String.fromCharCode`, `process["en" + "v"]`, a computed property in a destructuring and `[..].join("")` all fail
  like the plain spelling. Text that a child process runs (a `node -e` script, a CI runner template) is declared under
  `"ambientCapabilities"."governedText"` with its file, lines or marker comments, capability, target process and a
  reason. The check and `tool ambient` list each span as `governed: child-process text` and never count it as scanned
  clean. An entry that matches nothing, or a span with no read in it, fails as stale with the fix.
- bca3665: `SecurityDeps` and `SecurityDevDeps` fail when npm did not check the advisories. Before, an audit that asked nobody
  passed with "0 findings" in three cases:

  - npm could not reach the registry: it answers with an error message in place of a report;
  - npm's `offline` setting was on: it answers with an empty report that looks complete;
  - `NODE_ENV=production` or npm's `omit` setting was on: the audit of the whole tree left the development packages out.

  The checks now pass npm the settings the audit needs, and say what npm answered when there is no report to judge.

- bca3665: Breaking: a new standard check, `BehaviorChanges`, fails when a branch changes or removes what an existing test expects
  and none of its changesets says what that means. Add a line to one: `Behavior change: <what a user sees now>`, with a
  breaking bump, or `Behavior unchanged: <why the tests changed>`. `ApiContract` and `SurfaceContract` see a type or a
  command that changes, and neither sees another result behind the same type. The `app` preset leaves the check out.

  Behavior change: this release renames most functions and rewords many messages, so many existing tests expect new names
  and texts. The other notes of this release and `MIGRATING.md` name each one.

- bca3665: Breaking: `BenchmarkCoverage` fails when a `benchmarks/<name>/suite.mjs` cannot be loaded, for example because
  `defineSuite` refuses it. Before, such a suite was read from its committed `results.json` instead, so a suite that no
  longer loads passed. A package with no API also passed without loading its suites. Now every `suite.mjs` is loaded in
  every case, and each one that fails is reported with the whole error, including each problem `defineSuite` lists. A
  folder with a `results.json` and no `suite.mjs` is still read from its results.
- bca3665: Breaking: in a benchmark suite, the `input` key of the `call` form is now `createInput`, and the `instruments` that
  replace the clock and meters are `getNow`, `getCpuUsage`, `getHeapUsed` and `collectGarbage` (were `now`, `cpuUsage`,
  `heapUsed` and `gc`). There is no alias: `defineSuite` refuses a suite that still gives `input`, with a message that
  names `createInput`. MIGRATING.md lists each rename.
- bca3665: Breaking: `run-suite.mjs`, the command behind every package's `npm run benchmark`, now exits 1 when any benchmark
  case failed. Before, a case whose setup or run threw was recorded as `status: "failed"` and the run still exited 0, so
  a benchmark job passed with cases that measured nothing. Now each failed case is named on stderr (its id, then the
  error) and nothing is written. To keep partial results, pass `--allow-failed`. The results are then written, and
  `metadata.allowFailed: true` marks them as partial.
- bca3665: BENCHMARKS.md follows the family's writing rules. The generator's own sentences are at most 25 words. A "Varying"
  heading sits one level below its function or variant, so no heading level is skipped. `defineSuite` refuses any
  sentence over 25 words in the text a suite supplies, naming the field and how the sentence starts. That text includes
  `why`, `poorPerformanceMeans`, `complexityReason`, the descriptions and `notCovered` reasons. A package whose suite
  has longer sentences gets that list from `npm run benchmark` and splits them.
- bca3665: The benchmark kit's sentence rule is public: `getLongSentence(text)` and `MAX_SENTENCE_WORDS` from
  `@maverickcer/internal-package-contract/benchmark`. A package that tests its own suite text uses the rule `defineSuite`
  applies, instead of a copy that can drift.
- bca3665: `BuiltChunks`, a standard check: an app that loads several of a package's entries carries each function and class
  once. For each set of conditions the `exports` offer, resolved as Node resolves them, it follows the built files'
  relative imports. It fails on a function or class of more than 200 characters that two of those files define, a
  bundler's renamed copy included. A copy costs bundle size, and a class built twice breaks `instanceof` between the
  copies. An export that points at a built file that does not exist fails with the files to build. The helpers a
  bundler writes into every chunk by design (rollup's `_interopNamespace`, `_interopNamespaceDefault`,
  `_interopNamespaceDefaultOnly`, `_interopDefault` and `_interopDefaultCompat`; esbuild's `__toESM`, `__toCommonJS`,
  `__copyProps`, `__export`, `__reExport`, `__commonJS` and `__esm`) are skipped, and the result counts the copies it
  skipped; a package function given one of those names is skipped too.

  To move:

  - In `tsup.config.ts`, build every entry an app bundles in one config with `splitting: true`, then run
    `npm run build`. The package template already does.
  - A helper copied by hand into two source files needs one shared source file.
  - Name an entry built in its own pass, such as a command-line tool, in `.repo-contract/built-chunks.json` as
    `{ "apart": [["./cli"]] }`.
  - A copy inside a bundled dependency, which only its maintainers can remove, is recorded in the same file. `link`
    is optional:

    ```json
    {
      "upstream": [
        {
          "name": "stableId",
          "dependency": "@tanstack/charts",
          "reason": "...",
          "link": "...",
          "review": "YYYY-MM-DD"
        }
      ]
    }
    ```

    The record fails once its name is no longer found, once the review day passes, when the review day is more than
    90 days ahead, when its name, dependency or reason is empty, or when it has a key a record does not take.
    Records match by name alone, so a record also covers a copy of the package's own that has the same name.

- bca3665: A contract run refuses, before any check runs, flags that contradict each other: `--strict` with `--no-strict`,
  `--checks` with `--only`, a `--checks` that names no check, and a `--skip` or `--changed` that leaves no check to
  run. It also refuses a key it does not read in the `"internal-package-contract"` block of `package.json`, naming the
  keys it does read. `site` and `LandingPage` refuse a top-level key in `docs/site.json` the site does not read.

  `init` and `upgrade` refuse to start when `git status` fails in the folder, since they cannot tell what they would
  overwrite. A step that stops at its time limit or cannot start says so, with the limit, in place of "failed".

  To move: if a run stops with one of these messages, drop the flag it names, or fix or remove the key it names.

- bca3665: `internal-package-contract commit-stage` runs Prettier's check, ESLint and secretlint on the staged files, prints each step's time, and fails when a step fails or the total passes 10 seconds. `--budget-ms <n>` sets another budget.
- bca3665: The scaffolded `contract.yml` can start MongoDB 8.0 for a package's tests. Opt in from `package.json`, alone or next
  to `postgres16`:

  ```json
  "@maverickcer/internal-package-contract": { "ci": { "services": ["mongodb8"] } }
  ```

  The `contract` job then starts `docker.io/library/mongo` pinned by digest as a one-member replica set, so
  transactions work, listening on the runner alone. It sets `CONTRACT_TEST_MONGODB_URL` to
  `mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true`. Without the key it starts nothing and the variable
  is empty. If the server is not a writable primary within 120 seconds, the step fails, prints the container log and
  says to rerun.

  To adopt this in an existing package, copy the `ci-options` job's `mongodb-image` output and service entry, the
  `contract` job's `CONTRACT_TEST_MONGODB_URL` and its "Start MongoDB as a one-member replica set" step, from
  `template/contract.yml`.

- bca3665: The scaffolded `contract.yml` can start a Postgres 16 service for a package's tests. Opt in from `package.json`:

  ```json
  "@maverickcer/internal-package-contract": { "ci": { "services": ["postgres16"] } }
  ```

  The `contract` job then starts `docker.io/library/postgres` pinned by digest, waits for `pg_isready`, installs
  `postgresql-client`, and sets `CONTRACT_TEST_PG_URL` (a `postgresql://` URI, read the same way by libpq and the pg client) and `CONTRACT_TEST_PSQL` (the psql
  path). Without the key, no container starts and both variables are empty, so a suite that skips on an empty value
  passes everywhere else. A service name the workflow does not offer fails the job and names the ones it does.

  `init` writes `contract.yml` once. To adopt this in an existing package, copy the `ci-options` job, the `contract`
  job's `needs`, `services`, `env` and first step, and `ci-options` in the `required` job's `needs`, from
  `template/contract.yml`.

  The same block takes `"codeScanning": true`. A `code-scanning` job then uploads the contract's SARIF report to GitHub
  code scanning, so findings show on the pull request's lines. It is the only job with `security-events: write`. Copy
  that job, and `code-scanning` in `required`'s `needs`, from the template as well.

- bca3665: Two contract runs in one checkout take turns. The second waits for the first, naming its process, command and start
  time once, then runs. A lock whose process has died is taken over. The lock file appears whole or not at all, so a run never mistakes another's half-written lock for a damaged one. SIGINT, SIGTERM and SIGHUP release the lock before they end the run. The wait ends after 30 minutes with the next step;
  `--lock-wait <minutes>` or `IPC_LOCK_WAIT_MINUTES` sets it. Every file the standard writes goes through a temporary
  file and a rename, so a crash or a second run never leaves one half-written.
- bca3665: `ApiContract` fails a branch that removes an export, property or enum member the last release did not mark `@deprecated`. Deprecate in one release and remove in a later minor (a later major from 1.0.0). A deprecated class deprecates its own members. To opt out, set `"internal-package-contract": { "apiContract": { "requireDeprecation": false } }` in `package.json`.
- bca3665: `DocComments` and `documentation.json` cover a namespace re-export, `export * as name from "..."`. API Extractor gives
  one no release tag and an empty comment, so the namespace reads its summary from the `/** ... */` directly above its
  `export * as` line. Each public or beta member
  is listed under it and checked as an export named `name.member`, with every rule a top-level export has.

  To move: give each member of an `export * as` namespace a summary, and each function its `@param`, `@returns` and a
  fenced `@example`. Then run `npm run contract -- --checks DocComments`. `legalSurface` in `docs/surface.json` can name a
  member as `name.member`.

- bca3665: `DocsLinks` fails on a `#fragment` that names no element of a page in the built site under `docs/`, with the fix:
  point the link at the id the page has, or make the heading plain text. Off-site links and the README crawl are not
  read for fragments.
- bca3665: `DocsLinks` checks a link to the package's own GitHub repository or Pages site against the local tree instead of
  requesting it: the file or folder must be one git tracks, a `#L` anchor a line the file has, a Pages link a page in
  the built site. An own-repository link the tree cannot answer (releases, a badge, the repository root, a Pages file
  git ignores and the built site lacks) is requested; when it does not answer, the result is "not verified" with code
  `own-repository`, a fail only in a release run.
- bca3665: `DocsLinks` no longer passes a link that answered HTTP 429. A rate limit says nothing about whether the page exists,
  so the result is now "not verified" (code `rate-limited`), naming each URL. It does not fail the run, and fails in a
  release run (`IPC_RELEASE=1`).
- bca3665: `DocsLinks` requests only what an allowlist lets through, since a pull request can add any URL to a document and CI
  then requests it. Besides the local server it starts for the crawl, linkinator asks only https URLs on the default
  port of a public domain name whose every resolved address is public, and each redirect target passes the same rule
  before it is followed. An `http:` link, an IP address, `localhost`, a single-label name, a private or special-use
  suffix (`.local`, `.internal`, `.home.arpa`, `.lan`, `.test`, `.example`, `.invalid`), another port, or a URL with
  credentials is not requested, and the result names each one. The check calls linkinator's API, not its command.

  To move: an `http:` link the check named can be written as `https:` where the site serves it. A link to a host on a
  private network is not checked, so check it by hand.

- bca3665: A package's documentation reaches developers in three places from its TSDoc, with no extra tool run:

  - `generate` writes `documentation.json` when the package exports `./documentation.json`: every public export of
    every entry point with its kind, declaration, summary, parameters, return, examples, `@error` codes, defaults and
    source file, read from the committed API baselines. `generate --check` (the `GeneratedRegions` check) keeps it
    current. An entry whose `exports` target is nested more than 32 levels of conditions deep is left out, so a hostile
    `package.json` cannot exhaust the stack.
  - `generate` writes a browsable `documentation` object and its declarations when the package exports
    `./documentation` with `types` and `default`. Each export is a property whose doc comment is the export's own, so
    hovering `documentation["runtime/consent"].createConsent` shows what hovering `createConsent` does.
  - The `DocComments` check holds every public export to a summary; every function to an `@param` with text per
    parameter, `@returns` and a fenced `@example`; and every `*Options`, `*Props` and `*Config` property to a summary,
    and an optional one to an `@defaultValue`. No doc text promises what a library cannot (`compliant`, `certified`,
    `military-grade`, `audit-proof`, `100% secure`), outside a negation or quotes. It runs when the package exports
    `./documentation.json`, and passes otherwise.

  `generate` refuses an `exports` target for either file that leaves the package (`..`, an absolute path or a
  `node_modules` segment), as Node does, and writes nothing. `DocComments` fails on a `package.json` that is not JSON.
  It judges two same-named exports of different entries apart when the API model names no source file. The browsable
  object's module builds its data with `JSON.parse`, so an export or entry named `__proto__` stays its own key.

  To move: add `"./documentation.json"` (and `"./documentation"` with `types` and `default`) to `exports`, run
  `internal-package-contract generate`, then fix each comment `DocComments` names.

- bca3665: `@maverickcer/internal-package-contract/documentation-examples` exports `listDocumentationExamples(cwd, pkg)`: every runnable
  `@example` code block of a package's public exports. A package's own test compiles and runs each one, so an example
  copied from a hover, the docs site or `documentation.json` is known to work. The runtime, globals and aliases an
  example needs are the package's to supply.

  `listDocumentationExamples` and the `DocComments` check read each target's `current.api.json`, which ApiContract rewrites
  on every run, before its committed baseline. A fixed comment or example is seen without a baseline update.
  `DocComments` runs after ApiContract. The shipped `documentation.json` is built from the baselines.

  To use it: in a test, call `listDocumentationExamples(process.cwd(), pkg)` and compile and run each block it returns.

- bca3665: New standard check, `DocumentedImports`: every import of the package's own name that its documentation shows must
  resolve through package.json "exports". It reads doc comments in code, Markdown documents (code fences included) and
  unreleased changesets, and only the fenced code of MIGRATING.md and ADRs. A fence marked `before` (` ```ts before `) shows the
  code a migration moves away from: MIGRATING.md and ADRs skip it, and it fails anywhere else. A failure names the file, the line and the
  missing key or condition. A private package, or one with no name, passes.
- bca3665: Two additions to `generate` and the scaffold:

  - A `works-with` README region, generated from one catalog of the sibling packages and the package's own
    `"internal-package-contract": { "ecosystem": { "summary", "bridges" } }` block in `package.json`. It lists the
    siblings the package has a bridge for (all of them when it declares none), each with its link, package name and
    import path, and says the package works with them, never that it needs them. `init` scaffolds the markers and the
    block. A malformed block stops `generate`, naming what to fix.
  - `CITATION.cff` (Citation File Format 1.2.0), written from `package.json` by `generate` for any package that has the
    file, and kept current by the `GeneratedRegions` check. `init` scaffolds it; delete the file to turn it off. `generate`
    now writes every file through a temporary file and a rename.

  The scaffolded `SUPPORT.md` and `RELEASING.md` end with a "Next step" link.

- bca3665: `@maverickcer/internal-package-contract/errors` exports `IPC_ERRORS`, the catalog of every error code the package
  raises, with its types. A package that handles one of those errors matches the code and reads the fix from it. The
  pages in `docs/errors/` are written from the same catalog.
- bca3665: The baseline ESLint config has a rule of its own, `ipc/no-documentation-import`: library source (`src/`) imports no
  package's documentation export (`<package>/documentation`, `<package>/documentation.json`, or a path ending in
  `documentation.json`). So a production bundle never carries every export's docs. Tests, scripts and dev tooling may
  read it, and a type-only import is allowed. A specifier with a `?query` or `#hash` (`?raw`, `?url`) and a template
  literal with no substitution are judged like a plain string.

  To move: import the documentation export from a test, a script or dev tooling, not from `src/`.

- bca3665: The template's `eslint.config.js` turns on the type-checked tier from `./eslint-typed` (`no-floating-promises`,
  `no-misused-promises` and `await-thenable`, each an error). `upgrade` names the two lines to add when a package's
  ESLint config does not use the tier yet. MIGRATING.md, "To 0.22.0", says how to turn it on and what leaving it out
  loses.
- bca3665: New export `./eslint-typed`: `createTypedConfig({ tsconfigRootDir })` returns one ESLint block with the type-aware promise
  rules `no-floating-promises`, `no-misused-promises` and `await-thenable`, among others, as errors, over `src/`, `test/` and
  `examples/` TypeScript. Spread it after the baseline: `[...baseline, ...createTypedConfig({ tsconfigRootDir:
import.meta.dirname })]`. The `./eslint` baseline stays untyped.
- bca3665: - Every error and problem message in `scripts/`, `checks/` and `bin/` ends with what to do next, and
  `test/error-messages-next-step.test.ts` fails on any message that does not.
  - `internal-package-contract --explain <Check>` prints a check's doc comment: what it reads, when it fails, what an
    exception covers and where it runs. `--json` prints it as JSON. An unknown name exits 1 and lists the three
    closest names.
  - A run lists each check it did not run, whether `--checks`, `--skip` or `--changed` left it out, with the reason and
    what runs it. The report holds the same list under `omitted`. The Socket scan, which waits for every other
    check, says what to fix before it runs.
  - `init --dry-run` lists every file it would write and every setting it would change. `init --dry-run --json`
    prints the same as JSON. `init` ends with three next steps at most, each a command or a link.
  - `init` reads the package manager from the lockfile and writes its scripts. It refuses pnpm, yarn and bun, and
    two lockfiles at once, with the reason and the next step, and writes nothing.
  - A failure that comes from the environment (git, hooks, the Socket token, an old Node.js) names `doctor` as its
    first step. The executable names an old Node.js before anything else runs.
  - Colour never carries a result alone: every result keeps its `PASS`, `FAIL` or `SKIPPED` label. `NO_COLOR` turns
    colour off and `FORCE_COLOR` turns it on.

  Nothing to move.

- bca3665: Suppression and CodeRabbit record ids end in the full SHA-256 digest, all 64 hex characters, so two different
  findings cannot be made to share one. Records with the 12-hex ids of earlier releases keep working
  (accept-and-rewrite): a short id that starts the full digest of the same finding matches it, and is rewritten to the
  full id the next time the registry is written. `Suppressions` rewrites
  `.repo-contract/exceptions/suppressions.json` itself and says so; `CodeRabbit` rewrites `coderabbit.json` when it
  next reconciles. A 12-hex id that does not start the digest matches nothing.

  To move: commit the rewritten registry files when a run changes them. No hand edits are needed.

- bca3665: `generate` writes `llms.txt` for a package that has one: the package name, its description, and each README section
  that is a list of links, with full URLs. It follows the llms.txt proposal (version 2.1), a community proposal and not
  a standard. `generate --check` prints the lines it would change in a hand-written file. Create an empty `llms.txt` to
  turn it on.
- bca3665: Breaking: `GitHooks` fails when `contract-queue.hooksPath` is set but names a folder that does not exist, or one that
  is not the bundled hooks. Git's hooks hand each hook to that path, so such a path lets a commit through with no
  contract run. The message names the setting, its value and the `git config` line that points it at the bundled hooks.
  An unscoped `node_modules/internal-package-contract/hooks` is such a path under the scoped name. When the setting is
  unset, `GitHooks` reads `core.hooksPath` and warns when the hooks are not installed, as before.
- bca3665: `GithubActions` finds shellcheck and hands actionlint its path, so the shell in `run:` steps is always linted. With no
  shellcheck it fails and names an install command per OS; package.json
  `"internal-package-contract"."githubActions"."shellcheck"` names a binary outside `PATH`, or `"skip"` to run without
  shell lint, which the result records. `SHELLCHECK_OPTS` and `XDG_CONFIG_HOME` are handed on.
- bca3665: Two block tags record what an export means for the data it touches: `@legalConsiderations` (the data, the rules that
  commonly apply with the date each was read, the default and why, what changes if you change it) and `@tradeoffs`
  (what each setting gains and costs). Each place that shows `@legalConsiderations` shows with it "This is not legal
  advice. Check your obligations with a qualified adviser." They reach developers in four places:

  - On hover: the generated `documentation` object shows both blocks, one line per bullet, the notice last.
  - In `documentation.json`: each export and property has `legalConsiderations` and `tradeoffs` fields of their own,
    apart from `remarks`, and `legalNotice` beside any `legalConsiderations`.
  - On the API site: the bundled `config/typedoc` lists both tags in `blockTags`, after TypeDoc's own 42 and `@error`.
    The `typedoc-legal-notice` plugin, in the bundled `plugin` list, ends each `@legalConsiderations` block with the
    notice.
  - On the landing page: `site` adds a "Legal considerations" section listing every export and property with either
    block, ending with the notice. A package with neither block gets no such section.

  API Extractor keeps both tags in the API model without a `tsdoc.json`, so a package adds none.

  `DocComments` (only for packages that export `./documentation.json`) also fails:

  - when `docs/surface.json` has no `legalSurface` list (`[]` declares there is none), or the list names something that
    is no public export or `Interface.property`;
  - when a listed one has no `@legalConsiderations` or no `@tradeoffs`;
  - when a block breaks the format: a line that is not a `-` bullet starting with a label, labels out of order, no "Default
    and why:" line, a rule with no `(read YYYY-MM-DD)` date, more than 8 lines, or a promise word.

  `TypeDocConfig`, a standard check, reads every TypeDoc JSON configuration a build can use: each `typedoc*.json` at the
  root or under `.config/` (`typedoc.markdown.json` included) and each file a script passes with `--options`. It
  follows each through every file it `extends` as TypeDoc does, and judges each on its own. It fails when an
  effective `plugin` list leaves out `typedoc-a11y-search-label` or `typedoc-legal-notice`, or the effective `blockTags`
  leaves out a tag the standard uses, and it names the file whose list drops it. A package with no TypeDoc
  configuration passes.

  To move: add `"legalSurface": []` to `docs/surface.json`, then list each export that reads storage, keeps personal
  data or sets a retention period, and write its two blocks. A `typedoc.json` with its own `plugin` or `blockTags`
  replaces the bundled list: add `@maverickcer/internal-package-contract/config/typedoc-legal-notice` and the two tags to it.

- bca3665: `Licenses` is a check of this package's own, in place of repo-contract's `license` preset, and licensee leaves this
  package's dependencies. It reads `package-lock.json` (v2 or v3) and each installed production dependency's `package.json`, and
  judges each license by licensee 13's rules with licensee's own data: SPDX expressions, the OSI list, the Blue Oak
  Council ratings and the license corrections. A `.licensee.json` keeps its meaning, and a package without one is held
  to OSI approval. Without licensee's npm toolchain, a package that installs this one gets no tar 7, the
  source of the high advisories `npm audit` showed through licensee. A failure names each dependency, its version and
  its license, and says how to approve or replace it.
- bca3665: Breaking: `@maverickcer/internal-package-contract/logs` exports `createEvidenceLogHandler`, `createVerdictLogHandler`
  and `createRepoContractLogs`, which are repo-contract's `onEvidenceSaveToRepoContractLogs`,
  `onVerdictPrependRepoContractLogs` and `repoContractLogs`. The old names are not exported; MIGRATING.md lists the
  renames. The constants and types keep their names.
- bca3665: A contract run writes its report as SARIF 2.1.0 (`reports/contract/report.sarif`) and JUnit XML
  (`reports/contract/junit.xml`), and `--format json|sarif|junit` prints one of them on stdout. Each failing or
  degraded check is a SARIF result at level `error`, with a location where its rationale names `path:line`. JUnit has
  one testcase per check, with `failure` for a failure and `skipped` for a skip. The package also ships a JSON Schema
  2020-12 file for every file it reads under `.repo-contract/`, as `@maverickcer/internal-package-contract/schemas/<name>.schema.json`.
  To use them: run `npx internal-package-contract --format sarif`, or point your editor's JSON settings at a schema.
- bca3665: Each check, preset and config can be used on its own. `@maverickcer/internal-package-contract/checks/presets` exports
  `selectPresetChecks(name, checks)` with four named presets: `minimal` (`Format`, `Lint`, `Typecheck`, `Tests`),
  `library` (the whole standard), `app` (the standard without `ApiContract` and `PackedConsumer`) and `docs-only`
  (the documentation checks). The README's "Three ways in" section shows the whole standard, a preset and one item,
  and how to replace a check by its id.

  Each `OPTIONAL_CHECKS` entry carries `turnedOnBy`, one line saying what turns the check on, repeated in the
  README's "Optional checks" table. `getIsRealDay`, `computeRemediationDue` and `REMEDIATION_DAYS` live in `checks/remediation.ts`,
  so `BuiltChunks` and `SecurityDevDeps` import that module, not `SecurityDeps`; `checks/security-deps` re-exports them.
  `benchmark-record.yml` and `deploy-pages-typedoc.yml` give every input a description.

  To move: nothing, unless you import `OPTIONAL_CHECKS` and build its entries by hand; add `turnedOnBy` to each.

- bca3665: Breaking: `Naming` checks class properties that hold a function, written as an arrow or function, callable by type
  (`mkdir = makeDirectory`), or declared with a function type. A handler a class defines is `handleX`; `onX` stays for
  props. A class member that a type the class implements or extends declares now follows that declaration: it is judged
  where the package declares it, and passes when a dependency or TypeScript's library declares it. A new
  `platformMembers` setting, `{ owner, member, source, file? }`, exempts one member an outside shape fixes, name and
  parameters, on one interface, type alias or class only; an entry that no member matches fails the check, named. An
  object literal's member that can be called follows the type its place declares (a variable's type, `satisfies`, or a
  call's declared parameter, a generic one through its constraint) the same way, and is judged by its own name when no
  type declares it or the type does not resolve. Each string key a mapped type turns into a function member is judged
  at the union that declares it, unless a dependency or TypeScript's library declares that union.
- bca3665: Breaking: `Naming` also reads hand-written declaration files (`.d.ts`, `.d.mts`, `.d.cts`). A method, a
  function-typed property, a `declare function` or a function-typed `declare const` that is declared only there is held
  to the same rules as source, so a name that exists only in a declaration can newly fail. Generated declarations are
  not read: `dist/`, the API report folders and the baselines under `.repo-contract/api-contract/`.
- bca3665: Breaking: exported names follow the naming rules. Functions start with a verb (`expectationOf` is now
  `getExpectation`), constants are in capitals, and a function that took more than three parameters takes one options
  object. 238 exported names, members and options are renamed, with no aliases left behind. MIGRATING.md, "Exported
  names follow the naming rules", lists every old name, its new name and the subpath it is imported from.
- bca3665: Breaking: `ipc/no-network` and `ipc/no-weak-hash` follow a name to what it is, so a rename or a detour no longer hides
  one.

  `ipc/no-network` also reports: `globalThis["fetch"]`, `const { fetch: f } = globalThis`, a variable that holds the global
  object, and a cast; `createRequire()`, `module.require()` and `process.getBuiltinModule()`; a module named by a constant
  or a template; a module at an `http(s)://` address; `inspector`, `WebTransport`, `RTCPeerConnection` and `importScripts`;
  and the HTTP and socket packages such as `axios`, `got` and `node-fetch`. A type, such as `typeof fetch`, is no use.

  `ipc/no-weak-hash` also reports: `crypto.hash`, `createSign`, `createVerify`, `sign`, `verify`, `pbkdf2`, `hkdf`, Web
  Crypto's key functions and `Bun.CryptoHasher`; a function renamed on import or taken out of the module; an algorithm in
  a constant or a template; and packages that compute only such a hash, such as `md5`.

- bca3665: Every standard check that calls another service has a time limit:

  - `BranchProtection`: 5 minutes.
  - `GithubActions`, `SecurityDeps` and `SecurityDevDeps`: 10 minutes.
  - `CodeScanning` and `PackedConsumer`: 15 minutes.
  - `DocsLinks` and `SecuritySocket`: 30 minutes.

  A check stopped at its limit degrades as `environment:<Check>:timeout`. That is a warning locally and a failure under
  `--strict`, the CI default, until `.repo-contract/exceptions/environment.json` records why it is acceptable there. The
  message says what to check and how to raise the limit.

  The `init`, `upgrade`, `audit-pins` and `env` commands stop a git or `gh` query after 2 minutes and an install step
  after 15, and report it as not finished.

  To move: nothing for a normal run. A repository whose run needs longer sets a larger `timeoutMs` with `createCheckWithEvidence`
  (docs/customizing.md, "Customizing a check").

- bca3665: The checks that call the network share one guard (`scripts/network-guard.mjs`): `SecuritySocket`, `CodeScanning`,
  `BranchProtection` and `DocsLinks`. It holds each host to a rate (calls at once and the gap between starts), waits out
  an HTTP 429 or a spent GitHub quota (`Retry-After`, then `x-ratelimit-reset`, then a doubling backoff) and retries, and
  stops a request that outlasts its time limit with an error that names the host and the next step. A call that has to
  wait runs later; it is never skipped. Socket scores, code-scanning pages and checked links are kept for the UTC day in
  `node_modules/.cache/internal-package-contract/` (directory 0700, files 0600, written to a temp file and renamed), so
  parallel runs on one day share one request; a failed request is never kept, and CI never reads or writes the cache.
  `IPC_NETWORK_CACHE=off` turns it off.

  `SecurityDeps`, `SecurityDevDeps`, `SecuritySocket`, `CodeScanning` and `AmbientCapabilities` print a CWE id after the
  subject and severity of a finding that maps to one: `CWE-1395` for an `npm audit` advisory, `CWE-1357` for a Socket
  alert or a forbidden dependency, and the ids in a code-scanning rule's `external/cwe/cwe-<n>` tags. A finding with no
  well-known class carries none.

  To move: nothing. A tool that reads a finding line as text sees `(CWE-<n>)`, after a space, following the severity.

- bca3665: Breaking: `EngineMatrix` reads the exact minimum from `engines.node` with semver, so `>=22.12.0` needs Node.js 22.12.0,
  not any 22. A workflow tests the floor when a `node-version:` is exactly that version, or when it has the template's
  `node-floor` job. A line such as `22.x`, which sets up the newest 22, no longer counts. A range with no lower bound
  (`*`, `<24`) fails as unreadable.

  The new `internal-package-contract node-floor --output <file>` command prepares that job. It reads the exact minimum,
  packs the package into a fresh consumer under the OS temp folder, and refuses one with a `node_modules` in a folder
  above it. It adds each `nodeFloor.consumerDependencies` entry at its package-lock.json version and writes `exports.mjs`.
  That module loads every export but those `nodeFloor.skipExports` names, and fails when a dual entry's import and
  require sides export different names. The command fails when `scripts/smoke-floor.mjs` is missing and prints the
  smoke call. The template's `node-floor` job builds and packs on 24, then installs and runs on exactly the floor. New
  packages get a starter `scripts/smoke-floor.mjs`.

- bca3665: The CI matrix follows the Node.js release schedule. Every line in Active LTS or Maintenance blocks a merge: 22, 24
  and 26 on 2026-12-23. The advisory `verify-current` job previews the Current line when there is one. The
  scaffolded `contract.yml` gains a `node-26` job in `required.needs`, and this repository's own CI runs its suite on
  26 as well.

  `runtime/ci-jobs.ts` records the schedule with the day it was read and the hash of the source. `listNodeLines()`
  sorts the lines for a day. `auditNodeLines()` names each supported line, from `engines.node` up, that no gate job
  runs. The managed `ci-jobs-test` runs it against `ci.yml`. To adopt, add `26.x` to the test matrix, or set
  `"ciJobs": { "nodeLines": false }` for a package that does not run on Node.js.

- bca3665: The package installs from npm: `npx @maverickcer/internal-package-contract init`, and `@maverickcer/internal-package-contract@^<version>` as
  the devDependency `init` writes. A GitHub tag dependency works as before.

  For an install from npm, `init`, `sync` and `upgrade` pin each workflow that calls a reusable workflow of this
  repository to the commit of the release's tag. They read it with `git ls-remote`, so git must reach github.com.
  `PinConsistency` checks such a package offline: every pin is the same full commit, with the comment
  `v<installed version>`.

  To move a package pinned to a tag: run `npm install --save-dev @maverickcer/internal-package-contract@^<version>`, then
  `npx internal-package-contract upgrade v<version>`.

- bca3665: This package publishes to npm as `@maverickcer/internal-package-contract`, with provenance, once the owner turns it on by setting the `NPM_PUBLISH` repository variable after registering the trusted publisher.
- bca3665: New blocking rules. Each failure names what to change.

  - `Prose` also fails on `no longer`, `now`, `still` and `before this` in Markdown documents, and on `certified`,
    `compliant`, `guarantees` and `verified by a third party` in any prose outside a negation or quotes. To move: write
    what is true of the package; write what it checks or follows instead of a claim of standing.
  - `TypeDocConfig` fails when `GUIDE.md`, `SECURITY.md`, `PRIVACY.md`, `docs/*.md` or `docs/migrations/*.md` exists and no
    effective `projectDocuments` glob covers it, and when a project document links by a relative path to a file that is
    not one. To move: add `"projectDocuments": ["{GUIDE,SECURITY,PRIVACY}.md", "docs/{*,migrations/*}.md"]` to
    `typedoc.json` (the scaffolded file has it). A project document is published at
    `<site>/api/documents/<file name without extension>.html`.
  - `DocComments` also fails on a `@see` that names a repository-relative path, on a constant or class with no fenced
    `@example`, on an interface member with no summary, on an optional property of an options type with no
    `@defaultValue` (now also `*Settings`, `*Init`, `*Params` and a parameter named like an option bag), and, once
    `docs/` is built, on an `https` `@see` or `resources` link under the site URL that names no generated page.
  - `ReadmeStructure` and `LandingPage` fail on a first sentence over 25 words in the npm `description`, the README
    bold lead, the site `description` and `hero.heading`.
  - ESLint baseline: `ipc/no-weak-hash` fails on `createHash` or `createHmac` with MD5 or SHA-1 and on `subtle.digest`
    with SHA-1, in every file.
  - `createStandardChecks(env)`, `createMutationCheck(env)` and `createSecuritySocketCheck(env)` take the environment as a parameter, and the checks
    read no `process.env` themselves; `contract.ts`, the config the bin runs, passes it. The parameter is required, so
    a call without it is a type error rather than a run that silently loses its CI settings. To move: call
    `createStandardChecks(process.env)`.
  - The reusable release workflow refuses to publish 1.0.0 or later unless the caller passes
    `owner-approves-major-1: true`. The step that verifies what npm serves is named `Verify what npm serves`.

- bca3665: `Packaging` fails when the tarball would publish `TODO.md` or `BACKLOG.md` at any depth, and names each file with
  the fix: list only what ships in package.json `files`, or add the file to `.npmignore`.
- bca3665: `ReadmeStructure` allows a README of up to 400 lines, up from 220. The limit is still a ceiling; the section order
  and the badges are checked as before.
- bca3665: `internal-package-contract release-files` writes every file that carries the version after `changeset version`:
  `update-baseline`, then `generate`, then `skill` and `site` when the package has their JSON, stopping at the first
  that fails. The template's `version` script runs it. In a release run, a package with `docs/skill.json` fails until
  `AgentSkill` is on.
- bca3665: The reusable release workflow writes a CycloneDX 1.6 JSON SBOM and signs a build-provenance attestation. The `build`
  job runs Syft with `cyclonedx-json@1.6` on the unpacked tarball and the lockfile, and fails unless the file says
  `CycloneDX` and `1.6`. The `publish` job attaches `sbom.cdx.json` to the GitHub Release. It also runs
  `actions/attest-build-provenance` on the tarball, which stores a Sigstore-signed provenance attestation in the
  repository. Check a downloaded tarball with `gh attestation verify <package>.tgz --repo <owner>/<repo>`.

  To move: the caller `release.yml` needs `attestations: write` next to `id-token: write`. `init` writes it; in an
  existing package, add it to the `release` job's `permissions` or the run does not start. `ManagedFiles` shows the
  difference.

- bca3665: `report` now says what the last contract run found about the public API and the command-line surface, how benchmark medians and bundle sizes moved against the base, and which managed files the change touches. `report --comment --pr <number>` posts it as one pull request comment and updates that comment in place; `--dry-run` prints the request and sends nothing.
- bca3665: `CODE_REVIEW.md` has a generated `review-checklist` region: the sixteen review questions, each with the checks that answer it. `generate` writes it, and `GeneratedRegions` fails when it is stale. To move: add `<!-- ipc:begin review-checklist -->` and `<!-- ipc:end review-checklist -->` to your `CODE_REVIEW.md`, then run `internal-package-contract generate`.
- bca3665: `init --github --dry-run` reads the repository's rulesets and prints the request it would send, and sends nothing. `BranchProtection` now also fails a repository with no `CODEOWNERS` file in the root, `.github/` or `docs/`. To move: run `internal-package-contract init`, which scaffolds the file, or add one by hand.
- bca3665: Breaking: three functions in managed copies take one options object instead of four arguments:
  `auditNodeLines({ workflow, manifest, options, on })` in `test/_ipc/ci-jobs.ts`, and
  `loadTsconfigPaths({ product, root, tsconfig, fs })` and
  `resolveAliasImport({ specifier, importingFile, resolution, cache })` in `src/_ipc/resolve-tsconfig-paths.ts`.
  `loadTsconfigPaths`'s `tsconfigOption` argument is now the `tsconfig` key. There is no overload: a call that still
  passes the arguments in order throws a `TypeError` that gives the new call form. MIGRATING.md lists each function
  with its keys.
- bca3665: The npm name is `@maverickcer/internal-package-contract`. The `internal-package-contract` command and the
  `"internal-package-contract"` settings key in package.json keep their names.

  To migrate, run `npx -p @maverickcer/internal-package-contract@0.22.0 internal-package-contract upgrade v0.22.0`. It renames the devDependency, the import specifiers
  (`"@maverickcer/internal-package-contract/eslint"` and the like) and the `node_modules/` paths in the files git
  tracks, and leaves the settings key alone. While a package keeps the old name, `PinConsistency` fails with that
  command, and `sync --apply` stops before writing files that import the new name. MIGRATING.md lists each step.

- bca3665: Breaking: `SecuritySecrets` scans more, and a package's own config can no longer make it scan less.

  - A committed file that `.gitignore` also names, such as a `.env` added with `git add -f`, is scanned. secretlint skipped
    it and the check passed.
  - The files `npm publish` would send are scanned, `dist/` among them.
  - Token formats the preset does not know are found: Azure, DigitalOcean, Discord, Google, PyPI, Resend, Square, Stripe
    webhooks, Supabase, Telegram, Twilio and others, and a private key as short as an Ed25519 one.
  - A package's own config adds to the bundled rules. One that leaves out the preset or turns a rule off fails; list the
    exact value to allow in the rule's `allows` option.
  - The check creates `reports/` itself, so it passes on a fresh clone.
  - `commit-stage` scans with the same rules.

  `config/secretlintignore` is gone: only lockfiles are left out.

- bca3665: `SecurityDeps` enforces dependency remediation time frames. An exception record names the day its advisory was
  `published` (`YYYY-MM-DD`). The check accepts the finding only until that day plus the frame of its severity: 14 days
  for `high` and `unknown`, 30 for `moderate`, 90 for `low` and `info`. After that the contract fails until the
  component is updated, replaced or removed. A `published` day after today fails too, since it would stretch the frame.
  No record can accept a critical advisory. `createSecurityDepsCheck({ remediationDays })` takes a repo's own frames.

  `upgrade` adds `.github/workflows/dependency-advisories.yml`, which runs `SecurityDeps` every day. So a frame that
  ends between pull requests fails that day's run.

  The template SECURITY.md lists the frames, and targets for libraries with no advisory: reviewed at least every 90
  days, with a major update taken or declined in writing within 180 days. No check enforces those targets. A test holds
  the table to `REMEDIATION_DAYS`, so a changed default fails until the text follows.

  To move:

  - Add `"published": "YYYY-MM-DD"`, the advisory's publication day from its advisory page, to each record in
    `.repo-contract/exceptions/security-deps.json`. A record without it fails as incomplete.
  - A record whose advisory is older than its frame fails at once: update, replace or remove the component.
  - Run `upgrade` to add the daily workflow, and copy the template's time-frame section into your SECURITY.md.

- bca3665: `SecurityDevDeps` never warns. A critical development-only advisory fails at once. Every other one passes while it
  is inside the remediation time frame SECURITY.md gives its severity (high 14 days, moderate 30, low and info 90),
  counted from the day the check first saw an advisory on that package, and fails after. A wider range or a changed
  severity on the same package keeps that day. Each is listed with its due day. The check keeps those days in
  `.repo-contract/dev-advisories.json`, adding a new package with today and dropping a resolved one. It refuses a day
  in that file that is not a real date or is after today, saying how to fix it.

  To move: commit `.repo-contract/dev-advisories.json` when a run writes it, so CI counts from the same day.

- bca3665: New standard check, `SiblingRanges`: every range a package declares on a sibling package (by default every
  `@maverickcer/` package, `repo-contract`, `data-cap` and `internal-package-contract`) must admit that sibling's
  latest published version. A stale range fails with the range to write. When the registry does not answer, the result
  is "not verified", a new result class: the summary line counts it as "N not verified", `report.json` gives it the
  class `unverified`, and it does not fail the run. In a release run (`IPC_RELEASE=1`, which the shared release workflow
  sets) the same answer fails. Replace the check to change the siblings or the registry:
  `checks.SiblingRanges = createSiblingRangesCheck(env, { siblings: ["@acme/*"] })`.
- bca3665: Landing page and API site.

  - `site`: the install block shows a plain registry `npm install` line and its `pnpm add` form as install tabs (the WAI-ARIA Authoring Practices tabs pattern: arrow keys, Home and End,
    roving tabindex, `aria-selected`, `aria-controls`). Every command is visible without script. Other first commands
    render as before.
  - `site`: the landing page carries a schema.org `SoftwareSourceCode` JSON-LD data block built from `docs/site.json`
    and `package.json`. `docs/site.json` accepts an optional `programmingLanguage`. The page's Content-Security-Policy
    is unchanged.
  - `site`: `siteUrl` must end in a slash, and a missing `siteUrl`, `repoUrl`, `title` or `description` says what to set.
    To move: run `npx internal-package-contract site` and commit the regenerated `docs/`.
  - TypeDoc: the new `@maverickcer/internal-package-contract/config/typedoc-a11y-landmarks` plugin gives every API page a `main`
    landmark, skip links, heading levels that do not skip and a banner naming the package version. It is in the bundled
    `plugin` list, and the bundled configuration sets `includeVersion`. `TypeDocConfig` fails a `plugin` list that
    leaves it out. To move: add `@maverickcer/internal-package-contract/config/typedoc-a11y-landmarks` to your own `plugin` list and
    set `"includeVersion": true`.

- bca3665: `tool size` measures each budgeted entry as an app's bundler ships it: bundled with every chunk it imports, every
  export kept, tree-shaken, unminified, other packages left out. Each line says how many built files went into the
  measure, and `--json` records it as `files`. A built file the bundler cannot read fails the check and is named. An
  empty budget list fails, and so does an entry that is not `{ label, file, maxGzipBytes }` with non-empty strings and a
  whole number of bytes above 0. The tool bundles with `esbuild`, a dependency of this package.

  To move: run `size` after the bump. With code splitting an entry file holds little more than imports, so a budget set
  from it undercounted. Set each budget from the new figure, with the reason in a comment in `ci/size-budgets.mjs`.

- bca3665: `docs/skill.json` takes an optional `next`: up to five `{ "skill", "when" }` entries, each a skill's folder name and
  when to load it after this one. `skill` lists them in a "Next" section after "Verify".
- bca3665: Breaking: a new standard check, `SourceRules`, runs the rules for a library's source over `src/`, whatever the package's
  own ESLint config says. A config that left out the `./eslint` baseline or the `./eslint-typed` block passed `Lint` with
  nothing said. The rules: no network connection, no MD5 or SHA-1, no documentation import, no dropped or misused promise,
  and no plain mistake such as a `switch` that misses a case. An `eslint-disable` comment with its reason excuses a finding.

  The `./eslint` baseline adds ESLint's rules for plain mistakes in `src/`, covers `.tsx` and `.jsx` there, and refuses a
  comment that sets a rule (`eslint <rule>: off`). `./eslint-typed` adds `return-await`, `switch-exhaustiveness-check`,
  `require-array-sort-compare`, `no-for-in-array` and `no-array-delete`.

- bca3665: The package that `init` scaffolds names its placeholder export `getPackageName()`, not `packageName()`. It follows
  the naming rules that the contract applies to the package, which start function names with a verb. A package that
  was scaffolded earlier keeps its own source: nothing in it is managed.
- bca3665: `Tests` fails on a test left with `.only`. Vitest allows one outside CI, so a local run could pass on a single test.
- bca3665: Breaking: the bundled TypeDoc configuration and the Markdown report set `excludeInternal: true`, so the API site and
  report leave out exports tagged `@internal`, as a build with `stripInternal` leaves them out of the types.
  `TypeDocConfig` fails when the effective `excludeInternal` is false or unset, when a `modifierTags` list leaves out
  `@internal`, when a package.json script passes `--excludeInternal false`, and when a page of the committed
  `docs/api-report/` carries TypeDoc's `Internal` flag. Each message names the file or script. A report folder or page
  that cannot be read fails rather than passing.
- bca3665: The Markdown API report keeps the package's TypeDoc plugins. TypeDoc replaces a `plugin` list rather than adding to
  it, so `./config/typedoc-markdown` dropped every plugin `typedoc.json` loaded, and the managed
  `typedoc.markdown.json` failed IPC's own `TypeDocConfig`. The export is `config/typedoc-markdown.mjs`: it reads the
  plugins `typedoc.json` loads, resolving a relative one as TypeDoc does, and adds `typedoc-plugin-markdown` last.
  TypeDoc must run from the package's root, where `typedoc.json` is; otherwise it stops and says so. Run
  `npm run docs:api:report` once and commit `docs/api-report/`.
- bca3665: A new TypeDoc plugin, `./config/typedoc-minimatch`, lets TypeDoc 0.28 run with minimatch 11. TypeDoc installs minimatch
  10.2.6, which has two moderate advisories no 10.x release fixes (GHSA-c859-jr93-m5j4 and GHSA-g3hv-75wg-m249). The
  bundled `./config/typedoc` lists the plugin. To clear the advisories, add `"typedoc": { "minimatch": "^11.0.25" }` to the
  `overrides` of your `package.json`. If your `typedoc.json` has a `plugin` list of its own, add the plugin to it first.
- bca3665: `TypeDocConfig` asks a `projectDocuments` glob only for guides git tracks or would track, never a `TODO.md` or
  `BACKLOG.md`, and fails when a glob covers a file git ignores or a local TODO or BACKLOG file, since TypeDoc would
  publish it. The Markdown API report leaves out the project documents.
- bca3665: `UpdateFrames` also judges the GitHub Actions the workflows pin. It reads each `uses: owner/repo@<commit> # vX.Y.Z` line, asks GitHub (through `gh`) when that action's releases came out, and fails a pin that is 90 days behind a patch or minor, or 180 days behind a major. Decline a major by `owner/repo` in `.repo-contract/declined-updates.json`. An action with no release comment, or no releases, is named and not judged.
- bca3665: A new optional check, `UpdateFrames`, fails when a dependency the package ships is behind an update for longer than
  its time frame: 90 days for a patch or minor of the installed major, and 180 days for a new major unless it is
  declined with a reason in `.repo-contract/declined-updates.json`. It asks the npm registry when each release came
  out, and degrades as `UpdateFrames:lookup` when it cannot. An alias is looked up under the name it is published
  as. A dependency installed from git, a file or another registry has no release dates there, so the result names it
  and does not judge it. A package turns it on with
  `internal-package-contract add check UpdateFrames`.

  Nothing to move: it is off until a package names it.

- bca3665: `internal-package-contract verify-release` downloads the version the npm registry serves and compares each file with the same file at the release tag. It exits 1 and names a file that differs or that the tag lacks outside a built folder (`dist/` unless `--built <folder>` says otherwise), and 2 when the registry or the tag cannot be read.
- bca3665: The scaffolded `contract.yml` has a `windows` job that runs `npm run contract` on `windows-latest` without `Mutation`, `Accessibility` and `SecuritySocket`, and the `required` job waits for it. To move: copy the `windows` job and add it to `required.needs` in your `.github/workflows/contract.yml`.
- bca3665: Monorepo support. `--workspaces` runs the repository checks (`REPOSITORY_CHECKS`) once at the root and the contract in
  every workspace package, each in its own folder, and writes one merged report, `reports/contract/workspaces.json`.
  `--workspace <name>` runs one package, by name or folder. Workspaces are read from `package.json` `workspaces` (npm,
  yarn, bun) or `pnpm-workspace.yaml`. With `--scope affected`, a changed file selects its package and the packages that
  depend on it. `init` at a workspace root lists the packages and says to run it in each one; `init --root` brings the
  root itself under the standard.

  To use it, run `npx internal-package-contract --workspaces` at the root. A bare run is unchanged.

- bca3665: `Prose`, `DocumentedImports`, `Suppressions`, `Architecture` and `Duplication` fail when their scan read 0 files or
  modules, and say how to give them something to read.

### Patch Changes

- Every file the commands write is written on Windows even while another process has it open, such as a second run, a
  virus scanner or an editor. The write is tried again for about five seconds; before, it failed at once with `EPERM`.
- The MongoDB step of the synced `contract.yml` starts its container reliably. The readiness probe kept files in the
  image's data folder while the image's start script was changing that folder's owner, and a file that vanished in
  between stopped the container ("MongoDB did not become a writable replica set primary within 120 seconds"). The
  container's `HOME` is `/tmp`, outside that folder. To move: run `npx internal-package-contract sync`.
- bca3665: `Accessibility` downloads the Chrome for Testing build puppeteer-core pins when no Chrome or Chromium is on the
  machine, checks it against the SHA-256 this package recorded (and its code signature on macOS), and keeps it in
  `node_modules/.cache/internal-package-contract/chrome`. `IPC_CHROME_FETCH=0` turns the download off.
- bca3665: `Accessibility`: when TypeDoc's search box has no label, the failure says the bundled plugin probably did not run. A
  `plugin` list in a package's `typedoc.json` replaces the bundled one. To move: run
  `npm run contract -- --checks TypeDocConfig` to see which list drops the plugin, then add
  `@maverickcer/internal-package-contract/config/typedoc-a11y-search-label` to it.
- bca3665: The lockfile moves `domutils` to 4.1.2 (under `linkinator`), past GHSA-42h4-gpjh-8xhf and five related
  denial-of-service advisories. It stays inside the range its parent asks for.
- bca3665: `tool api-report` exits 1 with a line naming the cause when typedoc is missing, cannot start or exits non-zero, in
  place of an unhandled error. It runs the package's own typedoc with Node, without `npx`.
- bca3665: `ApiContract` and `update-baseline` accept two `apiTargets` subpaths that name one entry point: each counts as
  guarded. Before, only the last one did, and the other was reported as an export no entry point documents.
- bca3665: `Architecture` lets test code import test code: a file under a `test`, `tests`, `__tests__` or `__mocks__` folder may
  import another one. Source outside those folders may not import test code. An import with a query
  (`./x.js?second-copy`, a second instance for a test runner) resolves like the same import without it. Nothing to move.
- bca3665: ASVS map: row 3.4.3 says the generated pages are published to GitHub Pages, which sends no custom response headers, so
  the Content-Security-Policy stays in the meta tag. Row 15.2.5 records that this repository's CI runs `Mutation` in its
  own job with no secret and read-only permissions, and that its release proof requires that job to have passed.
- bca3665: The ASVS map's Level 1 gate now fails when a Level 1 requirement has no row in the map. Before, only a row that was
  there and open kept the Level 1 line out of the README.
- bca3665: A generated or managed file keeps its exact permissions when it is written again. Before, the process umask could take bits away, such as group write on a hook.
- bca3665: The benchmark checks read the suite a new package is scaffolded with. `init` writes it at `benchmarks/suite.mjs`, but
  `BenchmarkCoverage`, `BenchmarkComplexity` and the change report looked only in folders under `benchmarks/`, so they
  passed without reading it, and a local `npm run benchmark` wrote its results to `.benchmark-local/benchmarks/` in
  the folder above the package. They now read that suite, named `.` in their messages. A local run writes to
  `.benchmark-local/` at the package root, and the template's `.gitignore` lists `.benchmark-local/`. In
  `WRITING-BENCHMARKS.md`, the `npm run benchmark` line says where results go instead of naming `performance-*` folders.
  `sync-benchmark-guides` updates a package's copy.
- bca3665: `BenchmarkCoverage` judges each suite from its own `suite.mjs` declaration. A suite's options count as accounted for as
  soon as it declares them, before its results are measured again. A package whose first figures CI has not made yet
  gets real findings.

  Committed results are read only when the suite cannot be loaded; a suite with neither is reported with its error. A
  suite that imports its package by name loads the working tree's build, never an older copy in the root's
  `node_modules`.

  Loading a suite stops after 30 seconds and is reported as a finding, so a suite that never settles cannot hang the
  contract. Output a suite or its package prints while it loads is kept apart from the reading. Nothing to move.

- ab0f846: `BenchmarkCoverage` judges the API the branch ships. Each target is read from the `current.*` files `ApiContract`
  writes, else from its `baseline.*`, so a benchmark for a function added on a branch counts on that branch.
  `BenchmarkCoverage` runs after `ApiContract`. Nested targets such as `adapters/express/` are read too. Each function's
  parameter types resolve in its own target, so two targets that each declare an `Options` stay apart.

  `ApiContract` removes every target's `current.*` files before it extracts any, and again for a target whose
  extraction fails. So no target is read from an old or partial API. Nothing to move.

- bca3665: The benchmark guides a package carries start with the managed marker, as the other managed documents do, so a
  package's own tests can tell they are copies. `BenchmarkGuides` and `sync` want the same text. Run
  `npx internal-package-contract sync-benchmark-guides` once and commit both guides. The writing guide's "Good"
  example is two shorter sentences, and the `no-node-fs` examples cite no decision record by number, which in a
  package would point at its own records. IPC's own contract runs `BenchmarkGuides`, `EngineMatrix` and
  `BundledDependencies`.
- bca3665: - The `internal-package-contract` executable and `npm run contract` end any error no command handled with exit
  code 1. The executable prints the error and where to report it, and no later step can set a passing exit code. A
  usage mistake is told in one line, with no stack.
  - `Accessibility` scans every page on its list, 4 at a time, so it runs at most 4 Chromes at once and leaves no
    page out.
  - The `badges` command names an entry label that `size-summary.json` does not hold, and lists the labels it does.
    It reports an entry with no `gzipBytes` number with the command to run.
  - A check whose tool printed something other than the JSON it reads, or stopped with an error, says to fix what the
    tool printed and run the check again.
  - `SecuritySocket` refuses a `package.json` name or version that is not an npm name and semantic version before it
    starts `npm` or `socket`.

  Nothing to move.

- bca3665: Five commands that crashed or wrote a wrong value on unusual input refuse it or read it correctly:

  - `add export` stopped with a TypeError when a comment sat between a configuration key and its list, such as
    `"entry": /* the entries */ ["a"]` in `knip.json`. It reports the list it cannot find and says to move the
    comment.
  - The mutation badge script stopped with a TypeError when `--report` or `--out` was the last argument. It exits 2,
    saying the flag needs a path.
  - The benchmark page and summary renderers stopped with a stack trace, or read `undefined`, when a flag that takes a
    value was the last argument. They exit 1, naming the flag.
  - The changeset generator returned `Minor` or `MAJOR` from a `Changeset: Minor` trailer, which no changeset accepts.
    It returns the bump in lowercase.

- bca3665: `compiler-isolation` counts a bundled compiler package where client code could load it, not wherever its name
  appears. A name in data, such as `name: "@typescript/typescript6"` in a list of bundled dependencies, passes. An
  import or require specifier, a dynamic import, or a quoted call argument such as `tryLoad(load, "@typescript/typescript6")`
  fails. So does the name anywhere in a client closure that also loads a module by a computed name. `node:module` still
  fails wherever it appears. The `./build` entry must load the compiler, not just name it, for the check to count as
  proven.
- bca3665: `Crap` names how many `.mjs`, `.cjs`, `.mts` and `.cts` files its scan paths hold, because crap4ts reads only `.ts`,
  `.tsx`, `.js` and `.jsx` and gives those files no CRAP score. Coverage and Mutation judge them. Nothing passes or
  fails differently.
- bca3665: `listDeclaredNames` (security kit) reads source in dot-named folders under the source directory, such as
  `.generated/`. Before, it skipped every folder whose name starts with a dot, so names declared there were missing
  from what `detectInheritedReads` checks. It now skips exactly the folders the naming scan skips: `node_modules`,
  `fixtures`, `dist`, `.git` and Stryker's sandbox copies.
- bca3665: SECURITY.md lists the advisories a consumer's `npm audit` shows through IPC's development tools, under
  "Advisories in development tools". There are five, all moderate or low: glob, minimatch, qs, semver and katex. Each
  row says what the tool does with the affected code, whether the flaw can be reached through IPC, and the release that
  fixes it. None is in code IPC ships. npm applies `overrides` only in the root project, so IPC's own overrides do not
  reach a consumer. To clear these advisories, add the overrides SECURITY.md lists, each scoped to the tool its copy
  comes through.
- bca3665: `SecurityDevDeps` reads an optional `reviewed` record on an entry of `.repo-contract/dev-advisories.json`: the
  advisory ids and copies npm audit reported, the reason the advisory stays and what sends it back for review. The
  check keeps the record when it rewrites the file, lists the reason, and fails when npm audit reports an advisory or a
  copy the record does not name. A review never extends the frame.
- bca3665: The README is a short landing page. The long sections moved to one page each under `docs/`: costs, adoption, the check reference, exceptions, security, customizing, CI, release, benchmarks, mutation testing, generated regions, the landing page, legal considerations, optional checks, agent skills, shared files, the README layout and maintaining the standard. The text of each section is unchanged; only its place moved, so a link to a README anchor such as `#running-a-subset` leads to the page named in the README's Documentation list. `docs/quick-start.md` is one page from install to a first run. Every check has a generated page, `docs/checks/<Check>.md`, written from the doc comment at the top of its file in `checks/`, and `docs/checks.md` indexes them. `npm run docs:checks` writes the pages and `npm run docs:checks:check` compares them. A test fails when a page is stale, a check has no page, or a page has no inbound link. Consumers need no change.
- bca3665: `Duplication` measures the code that ships. Markdown, tests and stories kept beside the code under `src/` (`*.md`,
  `*.test.*`, `*.spec.*`, `*.stories.*`, `__tests__/`, `__mocks__/`) are left out of jscpd's count.
- bca3665: Every script decides whether it was started as a program by comparing real paths (`scripts/entry-point.mjs`), so
  through a symlinked install (an npm workspace, `npm link`, a `file:` dependency, pnpm) it runs instead of doing
  nothing and exiting 0. A test fails on any script that compares the started path with its own as written.
- bca3665: The generated `entry-points` table's tier column reads `Tier (0.x: a break ships as a minor, with a changeset)` while
  the package's version is `0.x`, so "Stable" reads no stronger than VERSIONING.md. From `1.0.0` it reads `Tier`. To
  move: a 0.x package's region is stale once, so run `internal-package-contract generate`.
- bca3665: The package lists a funding link (`funding` in package.json and `.github/FUNDING.yml`), shown as "Support this project".
- bca3665: `generate` writes the same bytes on every machine for the same inputs. A region takes the line ending its document
  already has (LF unless the document's first line break is CRLF), and a whole generated file is always LF, whatever
  `endOfLine` the package's Prettier settings name. A checkout with CRLF line endings no longer makes
  `GeneratedRegions` report a region as stale.
- bca3665: The generated landing page and one-page brief set a Content-Security-Policy and a `no-referrer` referrer policy in
  `<meta>` tags. The landing page's policy allows its own files and its inline theme script, by hash. The brief runs no
  script. The benchmark history page sets the same two policies, allowing its own inline style by hash. It links a commit or
  pull request only under an `https` repository URL, with each part encoded, links its readme only at an `https` or
  relative URL, and escapes `'` in the text it writes.

  Nothing to move: run `npm run docs` to regenerate the pages.

- bca3665: `docs/goals.md` lists each goal of the standard with how it is measured, its baseline and its date, and `docs/compared.md` sets the standard beside the tools people use instead, each row with the page it was read from. A weekly workflow, `metrics.yml`, appends the measurable figures (check counts, exceptions in force, first-try CI rate, release downloads) to `benchmarks/history/metrics.jsonl`. The package keywords now include `release-checks`, `typescript-package-template`, `ci-standard` and `api-baseline`. Consumers need no change.
- bca3665: `internal-package-contract init --help` no longer lists `--force`, and the README, the adoption guide and the quick
  start no longer say `--force` overwrites files. `init` never accepted the flag: it stopped with "unknown argument:
  --force". `init` overwrites nothing but a shared document, and that only with `--docs`. A test runs `init` with every
  option its help lists and fails on any it rejects.
- bca3665: `init` in an existing package goes on to `doctor` when `generate` needs something `package.json` does not say yet, such
  as the author's name or the `ecosystem` summary. `doctor` lists what to add. Before, `init` stopped there with exit 1.

  Nothing to move.

- bca3665: `init` in an existing package adds `scripts`, `devDependencies` or `overrides` to `package.json` only when it has
  something to put there, so a package that needs no override gets no empty `"overrides": {}`.
- bca3665: Known dependency advisories in this release:

  - This repository's own tree: none of the alerts GitHub has open for it (read on 2026-12-30).
  - What a package gets when it installs this release with the TypeDoc peers: 16 findings at 10 locked entries, measured on
    2026-12-26 with the OSV peer-floors check: minimatch 10.2.6 under Stryker, glob and TypeDoc (6); qs 6.15.1 (4); semver
    7.7.4 under API Extractor and `@rushstack/node-core-library` (2); minimatch 9.0.9 under `@ts-morph/common` (2); katex
    0.16.47 (1); glob 13.0.7 through linkinator (1). GHSA-ph72-6qx5-m2gq, published on 2026-12-30,
    adds one on that glob copy. npm reads overrides only from the installing package, so this
    repository's own do not reach a consumer. SECURITY.md, "Advisories in development tools", gives the overrides that
    clear them.

- bca3665: The files a package carries from this one cite no decision record by number or file name, so a package's own
  decision-record citation test passes on them. `runtime/no-node-fs.ts` names repo-contract's decision on process
  spawning by its title and links repo-contract's decisions folder. Run `sync` to take the new copy.
- bca3665: The MongoDB step of the synced `contract.yml` passes shellcheck: its wait loop no longer keeps an unused `attempt`
  variable (SC2034), and it reads `mongosh`'s answer from a here-string instead of a pipe, so `grep -q` stopping early
  cannot fail the check under `pipefail` (SC2337). A package's `GithubActions` check passes on the synced file again.
  To move: run `npx internal-package-contract sync`.
- bca3665: The Markdown API report (`typedoc --options typedoc.markdown.json`) builds with the bundled chain. It leaves out the
  plugins that work on TypeDoc's HTML pages, `typedoc-a11y-landmarks` and `typedoc-a11y-search-label`: the landmarks
  plugin stopped the report on its first page ("cannot find the content and navigation containers of TypeDoc's default
  layout"). It keeps `typedoc-legal-notice`, which works on the comments, and every plugin of the package's own.
  `TypeDocConfig` does not ask the Markdown report's configuration for the two HTML-only plugins.

  Nothing to move: a `typedoc.markdown.json` equal to the template's builds as it is.

- bca3665: The `markdownlint-cli2` dependency range is now `^0.24.2`. Its 0.24.0 release pins markdownlint 0.42.0, which pins
  `re2js` 2.8.6, inside GHSA-gg6h-894w-4m9c (high, `re2js` >= 2.2.0, < 2.8.7).
- bca3665: The published package holds MIGRATING.md, so the steps that `upgrade` and the release notes point to can be read in
  `node_modules/@maverickcer/internal-package-contract/MIGRATING.md`.
- bca3665: `Naming` no longer reads built Storybook output, `storybook-static/` (Storybook's default output folder) and
  `docs/storybook/`, which held thousands of generated names no one can rename. The list of generated folders is fixed
  in IPC and cannot be extended from a package, so it cannot be used to hide source.
- bca3665: The managed `src/_ipc/no-node-fs.ts` passes typescript-eslint's strictTypeChecked lint: it reads the rule's options as
  possibly absent.
- bca3665: The managed `no-node-fs` rule (`runtime/no-node-fs.ts`) is a plain rule object that imports only types from
  `@typescript-eslint/utils`, so a package's copy loads without that package installed. Its options, messages and
  documentation URL are unchanged. `sync` brings the new copy into each package.
- bca3665: `Packaging` runs `publint run` on the tarball that `npm pack --ignore-scripts` makes, after `Tests`, as
  `TypeResolution` does. It lints the file list and manifest a consumer installs, and the `prepare` script does not
  run while other checks read `dist/`.
- bca3665: Hostile text no longer slows the security kit or the landmarks plugin. Seven patterns took time that grew with the square
  of the text: trailing slashes in an origin, trailing dots and spaces in a file name, unclosed tags in model output, and
  unclosed headings in a page. Each now reads the text once, with the same result.
- bca3665: `dependency-pin-sync.yml` with `add-changeset: true` writes its changeset for a scoped dependency too. Before, the slash
  in the name pointed the file at a folder that does not exist, and the step failed.

  Nothing to move.

- bca3665: The skill's `references/api.md`, the benchmark report and the managed `WRITING-BENCHMARKS.md` write plain-text
  headings, so a heading's id is the same on GitHub and on the TypeDoc site.
- bca3665: The Prose check reads Markdown fences as CommonMark does: a fence closes only on a line holding a run of the
  opener's character, at least as long, and nothing else. A three-backtick block shown inside a four-backtick one
  stays code, so its lines are not read as prose.
- bca3665: `Readme` reads a README with CRLF line endings as it reads one with LF. A README checked out on Windows without a
  `.gitattributes` rule had no heading it could find, so every required section was reported missing.
- bca3665: `upgrade` leaves a quoted path into the repository's `.github/` folder alone, such as
  "internal-package-contract/.github/workflows/contract.yml": it names a file in the GitHub repository, not an import,
  so it keeps the repository's name instead of gaining the npm scope.
- bca3665: A contract run writes no value, 8 characters or longer, of an environment variable whose name holds TOKEN, SECRET,
  PASSWORD, PASSPHRASE, KEY, CREDENTIAL or AUTH. Every log under `reports/contract/logs/`, every report file, the
  GitHub step summary and every console line has each such value replaced by `[redacted NAME]`. A secret held under
  another name, or by a tool's own sign-in, is not recognised.
  `GithubActions` runs with `GITHUB_TOKEN` blank: the download of the actionlint binary is public, and
  `github-actionlint` would send the token on to any host its download URL redirects to. Socket score cache files are
  written readable by their owner only.

  Nothing to move.

- bca3665: The managed runtime files (`runtime/*.ts`, copied into a package by `sync`) give every exported function a summary, an `@param` for each parameter, `@returns` and a fenced `@example`, and every other export a summary. A package that re-exports one, such as `formatDisplayPath`, passes `DocComments` with the doc comment it carries. This package's tests compile each example against its file and run it. Run `npx internal-package-contract sync` to take the new copies.
- bca3665: The scaffolded Scorecard workflow pins `ossf/scorecard-action` v2.6.0, which runs Scorecard v5.7.0.
- bca3665: `SecuritySecrets`: the bundled secretlint config allows the sample secret key AWS publishes for Signature Version 4,
  so signing tests and examples can quote it. It reports every other AWS secret key. Nothing to move.
- bca3665: The tarball holds SECURITY.md, so a package reads the development-tool overrides recipe from
  node_modules/@maverickcer/internal-package-contract/SECURITY.md.
- bca3665: The dependency ranges for the MaverickCER packages this one runs now admit their latest releases: `repo-contract`
  `~0.16.0`, `data-cap` `^0.10.2` and `@maverickcer/env-cap` `^0.8.0`. The old ranges excluded them, so a consumer on
  the current versions installed a second, older copy that these checks ran against. The release workflow now stops
  before `npm publish` when any such range excludes the latest published version, and names the range to write.
- bca3665: `internal-package-contract tool size` holds each entry to what an app's production build ships when it imports
  only that entry: the entry and every chunk its static imports reach, bundled on its own, minified as size-limit
  minifies, each file gzipped on its own. Code it loads later through `import()` is reported on its own line ("…B
  more in N files loaded later through import()") and in `lazyGzipBytes` and `lazyFiles` of the `--json` output,
  and is not held to the budget. Budgets set against the entry file alone can now fail: measure again and set each
  budget from the new figure.
- bca3665: `skill` writes each name and signature in `references/api.md` as one code span, with a fence longer than any backtick
  run inside. So a template-literal type such as `` `custom:${string}` `` stays one span and passes DocsMarkdown
  (MD038). To move: run `skill` again.
- bca3665: The agent skill manual writes its `name` and `description` front matter as quoted YAML strings, so a description
  that starts with `@` or a quote, or holds a colon and a space, a space and `#`, or a line break, reads back exactly, and TypeDoc reads
  `skills/**/SKILL.md` without "Plain value cannot start with reserved character @". Run
  `npx internal-package-contract skill` to write the manual again.
- bca3665: Raises dependency floors to fixed versions; a Windows command-injection path through spawned npm/npx is closed.

  - `cross-spawn` is now `^7.1.1`, the first version past GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh and
    GHSA-w3gc-668g-rf8f. Consumers install without this package's lockfile, so the floor is in `package.json`.
  - Values taken from the tree being checked are validated before they reach a command line, and a refusal says what to
    change: the `github:` repository `upgrade` installs from, the `origin` owner and repository `gh api` is given, a
    pin's `# vX` tag comment, `--base` refs (`mutation`, `report`, `--scope`), the file names `mutation` and the
    secret scan pass on (the scan falls back to its glob for an unusual name), the tarball name `npm pack` prints, the
    script name `run-generated.mjs` runs, and `run-attw.mjs --exclude` entries.
  - A test compares the lowest version each production dependency range admits with a committed snapshot of
    high and critical advisories (`npm run advisories:refresh` rewrites it).

- bca3665: Every shipped source file starts with `SPDX-License-Identifier` and `SPDX-FileCopyrightText` comments, after the
  shebang where there is one. `REUSE.toml` gives the license and holder of the files that cannot hold a comment.
  `test/spdx-headers.test.ts` fails with the files to fix. The README names the changelog format (Changesets, not
  Keep a Changelog) and the commit format `Commits` enforces (Conventional Commits 1.0).
- bca3665: The standards README a package receives in `test/fixtures/standards/` writes each Source URL in angle brackets, so
  markdownlint's MD034 passes on it without an exclusion. A test holds every document under `template/` to MD034.
- bca3665: The Stryker packages require ^10.1.1, the first `@stryker-mutator/vitest-runner` release that joins test names the
  way Vitest 5 matches them. With runner 10.0.0 and Vitest 5 every mutant runs zero tests and survives. `Mutation`
  recognises the 10.1.1 runner as fixed and leaves it alone; an older runner a consumer installs itself is patched when the run starts.
- bca3665: The scaffolded RELEASING.md and SECURITY.md keep every sentence to 25 words, and a test now holds every document the
  templates ship to that rule.
- bca3665: `loadTsconfigPaths` reads a tsconfig as absent only when its `stat` fails with the error's own `ENOENT` or `ENOTDIR`
  code. Any other failure, such as `EACCES`, returns a warning that names the file and the code, since a file that
  cannot be read is not a missing one. A read failure's warning names the error's code too.
- bca3665: `TypeDocConfig` fails on a `tsdoc.json` beside the tsconfig TypeDoc reads. TypeDoc 0.28 then replaces the bundled
  `blockTags` with that file's tags and warns that it did, so a build that treats warnings as errors could never pass.
  The message says to delete it, since the bundled list already holds `@error`, `@legalConsiderations` and `@tradeoffs`,
  and names any block tag the file defines that the bundled list lacks.

  To move: delete `tsdoc.json`. If the message names a tag, give `typedoc.json` a `blockTags` list that keeps every
  bundled tag and adds it.

- bca3665: `typedoc` (`^0.28.20`) and `typedoc-plugin-markdown` (`^4.13.1`) are now declared as optional peer dependencies. The
  bundled TypeDoc plugins (`config/typedoc-*`) run inside the TypeDoc a package installs for its API docs, and those are
  the versions they work with. npm does not install an optional peer, so a package that builds no API docs installs
  neither. Nothing to move: a package that builds API docs from the template already has both as devDependencies.
- bca3665: These work on Windows now:

  - `update-baseline`, and `release-files`, which runs it, no longer stop with an error about the path of their own script.
  - `TypeDocConfig` names a `typedoc.json` that is not JSON instead of crashing on it, and prints every path with `/`.
  - `BenchmarkCoverage` prints why a suite could not load without a stray line end.
  - `describeKit` writes its record when the test file is on another drive than the package.

- bca3665: Each reusable workflow this package hosts (`api-baseline-sync.yml`, `benchmark-pr.yml`, `benchmark-record.yml`,
  `dependency-pin-sync.yml`, `deploy-pages-typedoc.yml`, `release-npm-changesets.yml`) sets read-only permissions at
  the top, and each job declares what it writes. A calling job grants what it granted before; no job gains
  or loses a permission. OpenSSF Scorecard's Token-Permissions check reads the top-level setting.

## 0.21.0

### Minor Changes

- c437242: Bump `repo-contract` to 0.15.0, and add two checks built on its new presets.

  - **`BundledDependencies`, in the standard.** It fails when package.json bundles a package (`bundleDependencies` or `bundledDependencies`) that `dependencies` does not declare. npm publishes each such name into the registry manifest as `"*"`, and Socket reports that as manifest confusion. A private package passes. The standard now holds 56 checks.
  - **`QuickStart`, optional.** Turn it on with `internal-package-contract add check QuickStart`. It runs the README's fenced `sh` block between `<!-- quick-start:begin -->` and `<!-- quick-start:end -->` against the packed tarball, in an empty project. It fails on a command that exits non-zero, on a run past five minutes, and on a README with no marked block. A command that fails with a network error code is the `QuickStart:network` degradation. It warns locally and needs an `environment.json` record in CI.

  What to do after upgrading: a published package that bundles an undeclared name fails `BundledDependencies`. Add each bundled name to `dependencies` at the version you bundle.

### Patch Changes

- c437242: The `PIN_SYNC_TOKEN` secret description in `dependency-pin-sync.yml` now points at the calling repository's
  `docs/ENVIRONMENT.md#ci-secrets-pin_sync_token`, which `internal-package-contract env` generates. Before, it
  linked this repository's `main` branch, which can describe a newer release than the one the caller pins.

## 0.20.0

### Minor Changes

- 8a65c12: Bump `repo-contract` to 0.14.0.

### Patch Changes

- 8a65c12: `AmbientCapabilities` skips everything under `node_modules/` in the tarball. npm packs that folder only for
  bundled packages, and with them their own dependencies, which `bundleDependencies` need not name. Before, a
  dependency of a bundled package was scanned as if it were the package's own code.

## 0.19.0

### Minor Changes

- 307f1c6: `ApiContract` and `SurfaceContract` no longer accept a version bump as the declaration of a change. Before, a package whose version had reached "baseline plus the required level" passed with no changeset. Baselines were never refreshed after a release, so env-cap (baseline 0.6.0, package 0.7.5) and data-cap (0.7.0, 0.10.0) passed every later breaking change. Now:

  - Both checks fail when a committed baseline records another version than `package.json`. The message says to run `internal-package-contract update-baseline` and to add it to the `version` script.
  - The template's `version` script, and this repository's own, run `update-baseline` after the build. The "chore: version packages" pull request then carries the baselines at the new version.
  - Only a changeset at the required level satisfies a diff.

  What to do after upgrading: run `npx internal-package-contract update-baseline`, commit the result, and append `&& internal-package-contract update-baseline` to your `version` script after `npm run build`.

  `SurfaceContract` now also reads every command a CLI's help lists. It runs `<bin> <command> --help` for each one. A removed command is breaking. A command's own flags and exit code are judged like the top-level ones. A baseline taken before this release is compared on the top-level help until `update-baseline` records the commands. Every listed command must print its help and exit without side effects.

  `CodeScanning` now counts the directories a root `action.yml` runs code from as shipped, such as `scripts/github-action/`. Before, an alert there was excused as development-only, although users run that code through the action's tag.

  The run help lists `--scope <mode>` and `--base <ref>`.

  The managed `release.yml` and `sync-internal-package-contract.yml` callers now set `permissions: {}` at the top, so only each job's own grant applies. OpenSSF Scorecard's Token-Permissions finding flagged the missing top-level block. `ManagedFiles` reports the difference until `sync --apply --update` copies it.

  New check, `Prose`: no em-dash and no `--` dash substitute in the prose a package writes, meaning Markdown outside code, comments in TypeScript and JavaScript, and full-line YAML and shell comments. Code, strings and tool directives such as ESLint's `-- reason` are never read. It judges one punctuation habit, not whether the writing is clear.

  `generate` has two regions that read only the package's own files: `action-inputs` (the inputs of `action.yml`: name, whether required, default, first sentence of the description) and `supported-versions` (`engines.node` and each peer dependency, marked optional where `peerDependenciesMeta` says so). Neither needs `docs/surface.json`.

  `SurfaceContract` also baselines each reusable workflow under `.github/workflows/` (one with `on.workflow_call`): its inputs, secrets and outputs, judged like an Action's. A removed input, secret, output or workflow is breaking.

  This repository's own release now tags a version only after proving a workflow run on the same tree passed its `contract` job, as the consumers' shared release already did.

  `ApiContract` and `SurfaceContract` also fail when a branch rewrites a committed baseline while `package.json` keeps the base branch's version. Comparing against a baseline edited in the same pull request would hide that pull request's own change. The comparison point is the merge base with `origin/$GITHUB_BASE_REF` (or `origin/main`). A release (a new version), a first baseline, and the refresh of a baseline that was already stale on the base branch are allowed. Without the base branch in the clone, the comparison is skipped.

  `SurfaceContract` can baseline the Markdown headings a package's generators write. List the renderer source files under `internal-package-contract.surfaceRenderers` in `package.json`. Every heading in a plain string literal is recorded, and a removed heading is breaking. Headings built from data are left out.

  The shared release workflow now publishes a tree only when a run on it passed `contract` and, where the run has one, `required`. This repository's own release does the same before tagging, and runs again when CI finishes on `main`, so a tag that could not be proven on the first try is retried.

  The baseline guard treats a version change as a release only on a `changeset-release/*` branch. On a pull request that branch must live in the same repository, so a fork cannot borrow the name. On any other branch a changed version excuses nothing, so a feature branch that runs `npm run version` cannot refresh its own baselines past a breaking change. Dropping `surfaceRenderers` from `package.json` reads as every recorded heading removed, which is breaking.

  `EnvContract` now fails when a file `internal-package-contract env` generates is stale. It still only warns about credential dates and ownership, which depend on the calendar.

  `Prose` also reads a comment after a comma or before a closing bracket, and treats a code span that wraps across two `//` lines as code.

  This repository's release retries a tag on the commit CI ran on (`workflow_run.head_sha`), never on a later `main` commit.

  Check rationales, report text and the benchmark report's prose use a colon, semicolon, comma or parentheses where they used `--` or an em-dash. Only wording changed; a script that matched the old text exactly needs updating. The `GENERATED FILE -- do not edit by hand` banner is unchanged. `GeneratedRegions` now runs on this repository itself, and its README states the Node.js range from `engines.node` in a generated region.

  Wording only: the benchmark workflows' log messages, two reusable-workflow input descriptions and the scaffolded issue-template contact link no longer use `--` as a dash. The generated `BENCHMARKS.md` uses shorter sentences. No check compares a committed `BENCHMARKS.md` with a fresh render, so nothing fails. To pick up the new wording without measuring again, run the suite with `--render`.

  `BranchProtection` now also requires the `required` status check where the package's CI has that job. That is a workflow under `.github/workflows` with both a `contract` and a `required` job, like the scaffolded `contract.yml`. A consumer whose ruleset names only `contract` fails the check until `required` is added to the ruleset (`internal-package-contract init --github` writes both). When the rulesets cannot be read, the check degrades exactly as before.

  Documentation only: the README defines a degradation once, before the check tables. Each check row names the degradation ids that check can record, such as `Commits:no-base`. The `Prose` row lists what the scan does not read. For the `PIN_SYNC_TOKEN` permissions, the README links to `docs/ENVIRONMENT.md`.

  Behaviour change: `upgrade` now also regenerates what the new release writes. After it syncs the managed files it runs `generate`, then `skill` when the package has `docs/skill.json` or turns on `AgentSkill`, then `env` when it has `ci/env.schema.ts`. It still never runs `update-baseline`: the baselines follow the package's own releases. The daily pin-sync pull request commits these files with the pin, since it stages every change. The move to this release still runs the previous release's `upgrade`, so run `internal-package-contract generate`, `skill` and `env` once by hand after it.

  Wording only, for adopters:

  - The README opens with what a package gets from the standard, what adopting it costs, and what it is not.
  - The pitch in `package.json`, the README and `--help` is now one sentence: "Reusable CI checks, workflows and document generators shared by every MaverickCER package, added and kept current with one command." `--help` names `init` and `upgrade` as those commands, and the README shows a real excerpt of `npm run contract` output.
  - `--help` lists `ambient` under `tool`.
  - The console prints a check's id once on a result line whose rationale already starts with it ("[FAIL] GeneratedRegions: [generate] stale …", not "GeneratedRegions: GeneratedRegions: …"). The rationale in `report.json`, the logs and the Markdown summary is unchanged.
  - The README's `Mutation`, `Tests`, `SecurityDeps` and `SecuritySocket` rows name the exception registry each check reads. The opening's "zero surviving mutants" now says a hand-verified record in `.repo-contract/exceptions/mutation.json` can exempt one.
  - The `PIN_SYNC_TOKEN` description of the reusable `dependency-pin-sync.yml` links to `docs/ENVIRONMENT.md` instead of listing the token's permissions.
  - The generated agent skill's "Authority" paragraph states what to do instead of what to avoid. `AgentSkill` reports the old text as stale.
  - `docs/ENVIRONMENT.md` takes this package's new wording for `SOCKET_SECURITY_API_KEY` (it fails under CI without a recorded exception) and `PIN_SYNC_TOKEN` (where to set `expiresAt`).
  - The benchmark report no longer says its dollar figures compare packages, which `READING-BENCHMARKS.md` advises against. Re-render with `run-suite.mjs <suite> --render`.
  - The managed `RELEASING.md` copy describes what a re-run does after a publish, and drops an em-dash from the `npm deprecate` example. `sync --apply --update` copies it.
  - New packages get a scaffolded `AGENTS.md` with a numbered loop and a done criterion, and `VERSIONING.md`, `CONTRIBUTING.md` and `SECURITY.md` that match what `ApiContract`, `SurfaceContract` and `BranchProtection` check today.

### Patch Changes

- 307f1c6: `CodeScanning` leaves out OpenSSF Scorecard findings. Scorecard uploads its results as code-scanning alerts, but they rate the repository (maintenance, code review, branch protection, dependency advisories, workflow token scopes), not code. The check treated the ones with no file as alerts in shipped code. They have no exception path, so every consumer's `main` failed `contract` once Scorecard had run. Pull requests still passed, because Scorecard only analyses `main`. The Scorecard report and badge still show these findings.

## 0.18.0

### Minor Changes

- 19a861f: The benchmark overhead gate judges accurate figures. The end-to-end baseline and with-package operations are sampled interleaved (A B, B A, ...; at least ten pairs at the suite's typical size), so the package's overhead is the per-pair difference, recorded with its median, mean, standard deviation and 95% confidence interval (`paired` on the with-package tiers; `overheadCi95Ms`, `overheadCi95Percent` and `pairs` on the analysis rows). `samplePaired` and `computePairedStats` are exported from the kit.

  The gate (`scripts/benchmark/gates.mjs`) fails only when the overhead ratio grew past the allowance _and_ the change is outside the two runs' intervals; a growth inside them is a note. A reference measured on another CPU model is reported, not judged: for fast work the ratio also depends on how much of a bare baseline is process start-up. The reusable `benchmark-pr` workflow therefore measures `main` on the same runner in the same job (`run-suite.mjs --typical-only`, from main's suite file with this checkout's runner) and passes it as a sixth `--example` field, which `render-summary` judges as the same-machine reference.

### Patch Changes

- 19a861f: The documents say what the checks do, and no more. The README now opens with a table of where each gate runs and what it cannot see, and every promise in README, EXCEPTIONS, TOOLKIT, SECURITY and CONTRIBUTING names its check, test or workflow. Claims that had no gate are narrowed or stated as limits: the `required` job blocks a merge only once a repository's ruleset names it (`init --github` writes it; the current consumers have not added it yet); a fix in a reusable workflow reaches a consumer when it re-pins the SHA, never on its own; the release `build` job runs the package's `verify` script, so only the `publish` job runs no repository code; the 0.17.0 release path has not yet produced a real release; the paired benchmark overhead gate ships in the next release and reaches a consumer when it re-pins; the `Commits` check rejects a `Co-Authored-By` trailer. The consumer templates get the same treatment: `contract.yml`, `release.yml` and the pin-sync workflow comments describe the ruleset and the `PIN_SYNC_TOKEN` as they are, SUPPORT directs readers to Issues (the scaffold does not enable Discussions), RELEASING names the contract-run requirement in the build job, and the benchmark guides drop vague wording.

## 0.17.0

### Minor Changes

- 5f5750e: Gates that could pass without looking now say so, and the documentation matches what the checks do.

  - `SecuritySocket` without an API key is a degradation (`environment:SecuritySocket:no-key`): a warning locally, and in CI, where the contract runs `--strict`, a failure unless `.repo-contract/exceptions/environment.json` records it. `init` writes that record with a 90-day expiry, so a new package is green on day one and decides about a token before the record lapses. A rejected token, a network error or a rate limit still fails outright.
  - `CodeScanning` no longer passes when the alerts could not be read: a repository with no code scanning enabled, or no GitHub remote, is a degradation (`environment:CodeScanning:not-enabled`, `environment:CodeScanning:no-remote`).
  - The shared release workflow's build job proves that a workflow run on a commit with exactly the released tree finished its `contract` job with success, instead of trusting the merge; it does not run the contract again. `check-packed-consumer --strict` now exits non-zero when the tarball cannot be installed, so the release build job fails on it.
  - The scaffolded `contract.yml` gains a `required` job that runs `if: always()` and fails unless every other job finished with success, and `init` requires both `contract` and `required` in the default branch's ruleset, each pinned to the GitHub Actions app so a check of the same name from another app cannot satisfy it.
  - Adoption mode no longer suspends `--strict`: a promoted check that could not run and has no exception record fails the run while the package is adopting, as it will afterwards; unpromoted checks stay advisory.
  - `BranchProtection` also requires the required-status-checks rule to be strict (a branch up to date with its base before it merges), as `init` has always configured it and SECURITY.md has always said.
  - The `eslint` baseline gains `ipc/no-network`: nothing under `src/` imports a network module or uses a network global; type-only imports are allowed.
  - New managed copies: `ci-jobs` and `ci-jobs-test` (a test that every job of `ci.yml` is waited for by the `required` job) and `vm-bundle` (runs a browser bundle in a `vm` context with no Node globals).
  - `update-baseline` updates the surface baseline of a package with no `typedoc.json` instead of failing to read it; this repository's own contract now runs `SurfaceContract`, `CodeScanning`, `EnvContract` and `GitHooks` as well, and `repo-contract.config.ts` lists every standard check it leaves out and why. Region markers inside a fenced code block are an example, not a region.
  - This repository's own release installs with `--ignore-scripts`, like the rule it imposes on consumers, and the pin-sync workflow dispatches `contract.yml` when a consumer has no `ci.yml`.

  Documentation: `SecuritySocket` and the pre-commit hook (`--scope affected`) are described as they behave; `ManagedFiles` names all five files it manages; EXCEPTIONS.md lists every registry and degradation code; stale version numbers, dates and the dependabot comments about TypeScript 7 and Changesets are corrected. The consumer template says Node 22, starts at TypeScript `^6.0.3` and Changesets CLI `^3.0.3`, and no longer blocks Changesets majors in dependabot.

## 0.16.0

### Minor Changes

- dc9720c: Bump `data-cap` to 0.9.0 and hand on its new `data-cap/observe` entry as `internal-package-contract/data-cap/observe`.

## 0.15.1

### Patch Changes

- c5edb93: The shared release workflow's "Create the GitHub Release" step now names the repository (`GH_REPO`). That job has no checkout, so `gh release` failed with "not a git repository" and, behind `continue-on-error`, every consumer release since 0.13.3 shipped without a GitHub Release. A test now requires `GH_REPO` or `--repo` on every `gh release` call in a job without a checkout.

  The Scorecard workflow template now uploads its SARIF to code scanning, so the per-check details behind the public score are readable by a reviewer (the public API keeps only each check's score and one-line reason). Consumers pick it up with the next `sync`.

  `TOOLKIT.md` gains "Evidence a reviewer can check": each package's single source of truth, the standard documents generated from it, how each format is validated, and how to attest a generated document in CI so a reviewer can verify it with `gh attestation verify`.

  `generate` has two new regions, both read from `docs/surface.json` like `entry-points`. `dependencies` states what installing the package adds, straight from `package.json` (dependencies, optional dependencies and required peers count as installed, as npm 7 and later install them; optional peers are left to the consumer), with a one-line reason per dependency (a missing or multi-line reason, or a reason for a package no longer declared, fails generation). `standards` lists the standard-format documents a package generates, each with the test that checks its format (generation fails when that test file is gone). `specs/generated-artifacts.md` joins the documents `generate` reads, and the new-package template carries a `dependencies` region in `ADOPTION.md`.

  `IPC_MUTATION_REPORT` no longer refuses the report of a real run. Stryker writes no entry for a file it places no mutant in (a module of re-exports, a module of types), so the report of a full run, or the merged slices of a sharded one, lacked those files and 0.15.0 refused it as made from another plan. A file the plan has and the report lacks is now accepted exactly when Stryker's instrumenter finds no mutant in the text on disk; a lacking file with mutants still refuses the report. `@stryker-mutator/instrumenter` is now a dependency.

  The `version` scripts of this package and of the new-package template run `npm install --package-lock-only` after `changeset version`, so a release no longer leaves `package-lock.json`'s own version behind `package.json`'s. That drift is what made the daily dependency-pin sync open a bump pull request that bumped nothing (#113).

  The official schemas packages validate their output against are now managed copies (`schema-sarif-2.1.0`, `schema-oscal-assessment-results-1.1.2`, `schema-cyclonedx-1.6` with the SPDX and JSF schemas it references, and `standards-readme`). Each is byte for byte as published at a release URL, with its SHA-256 pinned in `template/standards/README.md` and checked by this repository's tests. The CycloneDX files come from the specification's `1.6.2` tag rather than its moving `master` branch.

## 0.15.0

### Minor Changes

- 85528ba: Mutation testing can be split across parallel jobs. `IPC_MUTATION_SHARD=i/n` mutates slice `i` of `n` of the files the Stryker config selects, balanced by size and the same every time, and the `Mutation` check says which slice it judged and does not call an exception for another slice's mutant stale. `scripts/run-merge-mutation-reports.mjs` puts the slices' reports back into the report an unsharded run writes, and fails rather than writing a partial one. `IPC_MUTATION_REPORT=<file>` makes a run judge a report made elsewhere (the merged slices) by the same rule instead of mutating again, and adopts it only if it is evidence about this checkout: every mutant has a Stryker status, it covers exactly the files a full run mutates, and each file is the text on disk. A package whose full run outgrows a single six-hour job can now finish.

### Patch Changes

- 0ea105f: Bump `repo-contract` to 0.12.0.

## 0.14.0

### Minor Changes

- 7485b51: Add `--scope affected|full|auto` (and `--base <ref>`) to the contract run, built on `repo-contract` 0.12's affected-scope analysis. A bare run covers everything, as before. `--scope affected` runs only what the working tree's changes can affect: the `Tests` check names only the affected test files, `Mutation` mutates only the affected sources, `Crap` weighs only the functions of the affected files, and `Coverage` reports that the package-wide aggregate is not evaluated (a warning, never a pass) because a narrowed run cannot say it. `--scope auto` lets the environment decide: a pull request narrows, a push and a release do not, and `CI_FULL` forces everything. Wherever the analysis cannot be sure (a lockfile or tool config changed, a file it cannot place, a module that does not parse, git failing) it says so and everything runs. The scope is written to `reports/contract/scope.json` and printed at the start of the run.

  The pre-commit hook now runs `--scope affected`, and the Contract workflow template and this repository's CI run `--scope auto`. A push to main and a release still run everything, cold.

## 0.13.3

### Patch Changes

- 7bda133: The shared release workflow creates a GitHub Release for each version it publishes, with the notes taken from that version's CHANGELOG section in the published tarball (GitHub's generated notes when the package ships no CHANGELOG). Until now it created only the tag, so the Releases page stopped at the last release made before the tag-only flow. A failure creating the Release is shown on its step but never skips the npm verification that follows.

## 0.13.2

### Patch Changes

- 9f2cd92: - Updates `markdownlint-cli2` to 0.24 (markdown-it 15.0.3, smol-toml 1.9.1), so packages that install this standard no longer pull the vulnerable `markdown-it` 15.0.0–15.0.2 and `smol-toml` 1.8.0 copies.
  - The `Licenses` check uses the repository's `.licensee.json` as the policy through repo-contract 0.11.3, and `Tests` relies on repo-contract's own check that a run executed at least one test.

## 0.13.1

### Patch Changes

- fb9d697: The shared release workflow checks the published version with `npm view --prefer-online`, each query bounded to 20 seconds and the whole wait to a ten-minute deadline: `npm view` otherwise answered from npm's own cache, which still held the package from before the publish, so data-cap 0.8.0's release was marked failed although npm served it. `displayPath` keeps a file inside the root whose folder or name starts with two dots (`..cache/x.ts`) relative. A benchmark report also cuts a path that follows `=` or `key:` from a failure's message, and escapes a `|` (and any backslash before it) in the failed-measurement cell so it cannot add a column. The README's `CodeRabbit` row names every case in which the check still fails. The shared `no-node-fs` rule also reports `node:fs` named by a template literal with no `${}` and loaded through `process.getBuiltinModule`, and the shared tsconfig loader reads the config through the filesystem it is handed and reports what the compiler rejects in it (still using the paths that parsed) instead of ignoring it, and a config it cannot read as a warning too. The re-exported packages move to `@maverickcer/env-cap` ^0.7.0 and `data-cap` ^0.8.0, the scaffolded and shared workflows pin setup-node v7.1.0, upload-artifact v7.0.2 and download-artifact v8.0.2, and dev tooling takes Dependabot's pending updates. A benchmark report no longer presents an overhead the run could not measure as zero: when the package's median is not above the baseline's, the summary says no overhead was measured and the throughput ceiling is "not measurable" instead of an infinite figure.

## 0.13.0

### Minor Changes

- b3bf6ec: The `CodeRabbit` check is advisory: its findings are suggestions to adopt where they improve the code, listed as a warning, never a reason to stop a commit. A review of the same diff words its findings differently on every run, so a record keyed by the wording could never be relied on to match the next review, and the check could not pass on a large change. A review that cannot be read warns too; a broken `.repo-contract/exceptions/coderabbit.json` still fails. On a pull request, CodeRabbit's GitHub App review and review-thread resolution are unchanged.

## 0.12.0

### Minor Changes

- 49c9641: feat(adoption): a package that adopts the standard starts in adoption mode, where every failing check is a warning until it is promoted; `adopt` now adds every config, script and template the package lacks
- 49c9641: feat(skill): `skill [--check]` writes a package's agent skill (`skills/<name>/SKILL.md` within a word budget, and `references/api.md`) from `package.json`, `docs/surface.json`, the API baselines and the few things the author writes in `docs/skill.json`; the optional `AgentSkill` check fails on a stale or invalid skill
- 49c9641: feat(benchmark): require every parameter and key of every public function to be benchmarked or accounted for, and measure a second variable on its own (`BenchmarkCoverage`, `covers`, `sweeps`)
- 49c9641: feat(contract): build the benchmark page before the checks when the package defines `docs:benchmarks`, so the link check behaves the same locally and in CI
- 49c9641: feat(report): `report` writes what a change does to the package as Markdown to paste into a pull request, from git, the changesets, the exception registries, the decision records, the manifest and the contract's last report
- 49c9641: feat(clean-checkout): the `CleanCheckout` check type-checks only what git tracks (the index, so staged files count), in a temporary copy with this installation's dependencies linked, so a file hidden by `.gitignore` or never added fails on the machine that has it and not only in CI
- 49c9641: fix(mutation): a mutant that times out is run again alone before it counts, so a stalled machine is not reported as a loop, and the reuse of an earlier run keeps only a run in which every mutant was caught or left out
- 49c9641: feat(badges): every published figure says what it is. The coverage badge reads "lowest of 4" and `coverage.json` beside it gives all four measures (lines, statements, functions, branches) with what each counts; the mutation badge says "detected of applicable" and `mutation.json` gives the count of each status; the size badge shows the size against its budget, with `size.json`. `tool badges` takes `--coverage <file>` and `--no-size`, so a package with its own coverage aggregate uses it instead of keeping a copy of the generator
- 49c9641: feat(benchmark): a benchmark run outside CI writes to `.benchmark-local/<suite>/`, which is never committed, and the checks read it in preference to the committed results; only CI's figures are committed and published
- 49c9641: feat(docs): keep the shared process documents (code of conduct, support, releasing) current in every package, and scaffold them in full
- 49c9641: Take any check apart and put it back: `internal-package-contract/checks/parts` splits a check into its evidence and its policy (`evidenceOf`, `policyOf`, `composeCheck`, `withEvidence`, `withPolicy`, `evidenceOfAll`, `policiesOfAll`). The evidence scripts (`./scripts/*`) and the shared runtime modules (`./runtime/*`) are now exported directly, and an IPC benchmark suite covers the new exports.

  `internal-package-contract/logs` re-exports repo-contract's `onEvidenceSaveToRepoContractLogs` and `onVerdictPrependRepoContractLogs` (and `repoContractLogs`), so a package that runs its own contract gets the one-log-per-check hooks without installing `repo-contract`. The contract run itself now uses them, and prints a failure as soon as its verdict exists. Needs `repo-contract` 0.11.0 or later.

  `env-cap` and `data-cap` are now dependencies of this package, and every entry point is exported (`internal-package-contract/env-cap`, `/env-cap/build`, `/data-cap`, ...), so a package that uses this one installs neither itself. A new `env` command documents the credentials and settings a package depends on from `ci/env.schema.ts` into `docs/ENVIRONMENT.md`; a new `EnvContract` check warns (never fails) about a credential that is expiring or expired and a document that is out of date; `init` scaffolds the contract, the `docs:env` script and a weekly `env-rotation.yml` workflow (managed by `sync`) that opens one issue when a credential is due; and `doctor` reports it. Nothing in it is required: a package with no contract passes. A missing Socket API key is now a warning in CI as well as locally.

- 49c9641: feat(mutation): `mutation [--base <ref>] [file...]` mutation-tests what a change touched, and the source files the changed tests import, as a fast loop while writing: every mutant of those files, never an earlier result, under the package's own concurrency; it is advice, and the full `Mutation` check stays the gate
- 49c9641: feat(mutation): a mutation run over inputs that have not changed in any way is not run again: the evidence of the last clean run for the same hash of every file git does not ignore (and of the Node.js version) is put back for the check to judge, never under CI; `IPC_MUTATION_MEMO=0` runs it regardless

  The `Mutation` check also always runs every mutant (`--force`), ignoring any incremental file, so a result carried over from a run made under other conditions can no longer stand in for a cold run.

- 49c9641: feat(benchmark): remove the per-benchmark regression threshold, and warn when a function's big-O cannot be determined
- 49c9641: feat(setup): one command to adopt this standard in an existing package or start a new one, with `adopt`, `setup` and a read-only `doctor` that lists what is left
- 49c9641: feat(tools): run the size, badge, API-report, CommonJS-interop and compiler-isolation helpers from here, add an optional AmbientCapabilities check with `add check`, and keep more of the files every package shares current
- 49c9641: feat(env): the standard ships the contract for what it reads from the environment, and `env` includes it in every package's `docs/ENVIRONMENT.md`; the scaffolded `ci/env.schema.ts` no longer repeats it, so the explanation lives in one place and cannot drift
- 49c9641: fix(git-hygiene): `GitHygiene` fails on an import in tracked source that resolves only to a file git does not track, which is how a `.gitignore` pattern that was too wide hid source from every clean checkout while every local check passed
- 49c9641: feat(upgrade): `upgrade <tag>` moves a package to a release and updates the pin, workflows, managed files, landing page and benchmark guides in one step
- 49c9641: feat(verify-consumers): `verify-consumers <checkout>...` runs each dependent package's fast offline checks with the standard it has installed and with this one, in throwaway copies, and names every check that got worse; it also says where an install would add its own copy of a package the standard depends on

### Patch Changes

- 49c9641: fix(runtime): recognise a generated file only by a marker that opens a comment, so code or prose that quotes the marker is not taken for one
- 49c9641: fix(tests): tests start without the variables a git hook supplies (the repository, the settings and the author of the commit being checked), so they no longer fail under a hook that passes by hand or run git against the real repository
- 8ac8b1f: The shared `no-node-fs` rule also reports `node:fs` reached through a re-export (`export ... from`, `export * from`) or TypeScript's `import x = require()`, and matches an `allow` pattern written relative to the working directory (`src/cli/**`) against the absolute path ESLint gives it, on Windows too, and when the working directory is a filesystem root; the matching is the shared `glob` copy's new `matchesAllowList`, so a package's own lint rules can use the same. A benchmark report shows only the first line of a failure's message, with every absolute path in it cut to its file name, so a stack trace and the paths of the machine that ran it stay out of the published page. WRITING-BENCHMARKS.md records the two exceptions suites already use (a per-function `tiers` with its `tiersReason`, and benchmarking internal source), and the scaffolded and environment-rotation workflows pin the same v7 checkout, setup-node and upload-artifact actions as the rest. This package's own release works again under Changesets 3, which stopped versioning a private package unless `privatePackages.version` is set: the Version Packages pull request for this release could not be opened without it.
- 49c9641: fix(benchmarks): give each category's package-cost heading its own id, and say in the reading guide that a worse growth class is a third failing gate
- 49c9641: A mistyped command now stops with a suggestion instead of starting the whole contract. `isGeneratedFile` in the shared runtime reads only the first twenty non-empty lines instead of splitting the entire file, so its cost no longer grows with the file; packages pick it up with `sync --apply --update`.

## 0.11.0

### Minor Changes

- 2410ab9: Bump `repo-contract` to 0.10.0.
- 7291bdd: The `typescript` dependency moves from 5.9 to 6.0. It is the compiler API IPC's own checks load, so consumers resolving it through IPC now get TypeScript 6.

### Patch Changes

- b316933: This repository's own release workflow no longer tags a version before it is merged. While changesets were pending it read the version the Version Packages step had just bumped in its working tree, tagged the unmerged release-branch commit with it and moved the floating major tag there (v0.9.1 and v0 pointed at a commit that never reached main). It now tags only when there is nothing left to version, and tags the commit the run is for.

## 0.10.0

### Minor Changes

- 23125f7: TypeScript 7 (the native compiler) is now part of the standard. The scaffolded `contract.yml` gains a `typescript-7` job that type-checks the package with the TypeScript 7 compiler while the development toolchain stays on TypeScript 5 or 6 (typescript-eslint, typedoc and API Extractor need the compiler API TypeScript 7 does not ship), and this repository's own CI runs the same check. Delete the job from a package that cannot type-check under TypeScript 7 yet.

### Patch Changes

- 30965ef: The ApiContract check now accepts a package version that has already reached the minimum the API diff requires. A release pull request has consumed its changesets and bumped `package.json`, so it has no changeset left to declare the level; the check used to fail it for exactly that, even though the bump was already applied.
- 5049e93: The benchmark kit's sampling test no longer assumes a timer finer than the platform's, so it stops failing intermittently on Windows, where a 2 ms timer fires about every 15 ms.
- 0de6552: The shared Stryker baseline now runs one worker. With several, tests that spawn processes contend for CPU: they time out and count as kills while other mutants lose their attributed runs, so the survivors differ from run to run and a full run is slower, not faster. A consumer with a purely synchronous suite can raise `concurrency`.

## 0.9.0

### Minor Changes

- 42eec17: Make the standard enforceable and honest ahead of 1.0.

  - Contract: `standardChecks()`, a `Suppressions` check (inline disables/ignores need a record), a dev-tooling audit, a skipped-tests registry, a required-status-checks `BranchProtection` check, and an exceptions inventory with `--skip`/`--strict`, durable run reports and recorded environment degradations.
  - Exceptions: v2 records (owner, expiry, review, scope, rationale and more), `policy-rule` methods, widened Socket types, legacy v1 tolerance.
  - Mutation always runs, reports ignored mutants, and covers the exception matcher; the harness runs the full suite.
  - Benchmarks: same-run ratio gates, asymptotic fit with R², an accessible server-rendered history page, a post-merge record job and no bot commits into pull requests.
  - Release: a split version/build/publish pipeline, npm pinned, a floating `v<major>` tag, workflows pinned by commit SHA and re-pinned with the dependency; nothing automated can publish `1.0.0`.
  - Accessibility scans every section and each kind of API page; `ApiContract` targets come from `package.json` exports.
  - IPC now holds its own scripts and checks to the standard (coverage, CRAP, duplication, architecture), and depends on `repo-contract` as `~0.8.8`.
  - `TOOLKIT.md`: how the four packages relate, and a glossary.

## 0.8.1

### Patch Changes

- 462c0af: Let this repository's own CI be started on demand (`workflow_dispatch`), so the dependency-pin sync can run it on the pull requests it opens with its own `GITHUB_TOKEN`, which GitHub does not run CI for by itself.
- 260f1d2: Bump `repo-contract` to 0.8.8.

## 0.8.0

### Minor Changes

- 1ec31a0: Replace the cross-repository release dispatch (and the `CROSS_REPO_PAT` secret that expired) with a pull. The shared `dependency-pin-sync` workflow now takes optional inputs, opens no PR when the pin is already current or a PR for it already exists, derives the changeset severity from the version change, and is called from daily `schedule` triggers (plus manual `workflow_dispatch`) using each repo's own `GITHUB_TOKEN`. The "Notify dependents" release step and `consumers.json` are removed, and the scaffolded `sync-internal-package-contract.yml` is the pull-based one. The package and the `init` scaffold now override `adm-zip` to 0.6.1, which clears its published advisories (reached only through `github-actionlint`), and the README explains that consumers must add the same override themselves.

## 0.7.0

### Minor Changes

- 793571b: Add the local-only `CodeScanning` check. It reads the repository's open GitHub code-scanning alerts with your own `gh` login (a no-op in CI) and judges each by where it is: an alert in code that builds, runs or ships must be fixed and cannot be waived; an alert in development-only code (tests, unpublished `scripts/`, docs, examples, benchmarks, `.github/`, `*.config.*`) is rejected with a standing, auto-written record in the git-ignored `.repo-contract/exceptions/code-scanning.json` (the only accepted `exceptionType` is the new `dev-only-not-shipped`). `init` now ignores that registry. The shared workflows and the scaffolded `contract.yml` no longer use any npm or action caches, and the Socket-score `actions/cache` step is gone, because a cache written by a workflow that runs pull-request code can be poisoned (CodeQL `actions/cache-poisoning`). Also fixes the incomplete tag sanitization in `check-docs-fragments.mjs`.

## 0.6.0

### Minor Changes

- c50bc27: Spend Socket quota sparingly. The CLI now runs `SecuritySocket` last and only when every other check passed (otherwise it prints `[SKIPPED] SecuritySocket`), and the score script caches successful scores per `<package>@<version>` for 24 hours (`IPC_SOCKET_CACHE_DIR`, `IPC_SOCKET_CACHE_TTL_HOURS`, `IPC_SOCKET_CACHE=off`); the scaffolded `contract.yml` persists the cache with `actions/cache`. The shared `dependency-pin-sync` workflow also now handles git-sourced dependencies (`github:owner/repo#main`) by re-resolving the branch head instead of running `npm install name@version`, which cannot resolve for a package that is not on npm.

## 0.5.0

### Minor Changes

- 0d1e90a: `SecuritySocket` now waives supply-chain-risk alerts instead of forbidding them: every alert below `critical`/`high` needs a finding-specific record with all five fields fully written (`justification`, `alternatives`, `remediation`, `method`, `exceptionType`), and the only accepted `exceptionType` is the new `required-for-package-to-exist` -- the flagged dependency or behavior is why the package exists. Critical and high alerts stay forbidden.

### Patch Changes

- d93a0c9: Key `SecuritySocket` exception records for the scored package's own alerts by the stable word `self` instead of its version (`socket:<name>@self:<alert>`), so a release no longer orphans every record and fails the next run. Alerts on dependencies keep their `package@version` ids.

## 0.4.0

### Minor Changes

- 3f23d64: Adds a shared benchmark engine (`scripts/benchmark/`) generalizing the tiered
  benchmark + committed history + PR-comment summary + Pages history chart
  methodology env-cap and data-cap each independently built.

  - `append-history.mjs`: appends a compact entry to a consumer's committed
    history file. History schema v2 carries each tier's full `inputs` object
    through (not just a derived throughput figure), plus a generic
    `unitsPerSecond` and a `versions` object copied from the run's own
    metadata. Old (schema v1) history entries remain valid as-is.
  - `classify-complexity.mjs`: infers an algorithmic complexity class
    (`constant` through `exponential-or-worse`) per benchmark group from its
    tiers' `{ medianMs, inputs }`, and flags a **complexity shift** when the
    inferred class changes since the last recorded run -- a stronger, machine-
    independent signal than an ordinary regression-percent budget breach.
  - `render-summary.mjs`: renders the highlight-only PR-comment summary,
    leading with complexity-shift flags ahead of budget-breach highlights.
  - `render-page.mjs`: builds a static `docs/benchmarks/index.html` history
    page (small-multiples line charts per group, complexity-class annotated,
    bounded to the most recent ~200 entries), generated fresh on deploy and
    never committed.
  - `.github/workflows/benchmark-pr.yml`: reusable `workflow_call` workflow
    consolidating env-cap's and data-cap's near-duplicate `benchmark-pr` CI
    job, now calling into the scripts above.

  Consumers adopt this via three thin npm scripts
  (`benchmark:history`/`benchmark:summary`/`benchmark:page`) that forward to
  this package's own scripts -- see the README's new "Shared benchmark engine"
  section. Actually rewiring env-cap's and data-cap's own `package.json`/CI
  onto this engine is a separate follow-up.

- 24e4367: Make the package the strict foundation for every consumer. Adds the `NoMinify` and `DistNoUrls` checks (the latter reconciled through an exceptions registry and built on `repo-contract/presets`'s `distNoUrls`), rewrites `SecuritySocket` on `socket package score` so it fails whenever Socket cannot run and prints CI-vs-local setup steps, adds `init --name/--owner/--description` that scaffolds a complete package, and ships the self-contained benchmark kit (`internal-package-contract/benchmark`, `run-suite.mjs`, the `WRITING-BENCHMARKS.md` / `READING-BENCHMARKS.md` docs) with a generalized `benchmark-pr.yml`. Requires `repo-contract` 0.8 or newer. Breaking while 0.x: consumers need the new checks' exception records and a Socket API key in CI.

### Patch Changes

- bd87e5d: Fixes `Crap`: `@danibram/crap4ts`'s own CLI calls `process.exit()` immediately
  after an un-awaited `process.stdout.write()`, which can terminate the process
  before a large report (hundreds of functions) finishes draining through the
  OS pipe's own backpressure -- silently truncating captured stdout and making
  this check fail with "crap4ts output could not be parsed as JSON" on an
  otherwise-healthy run. Confirmed to reproduce on an unmodified checkout,
  independent of any consumer's own source, once a consumer's function count
  grows large enough to push the report past the pipe's buffer size.

  `Crap` now passes `--output reports/crap.json` and reads that file directly
  instead of relying on captured stdout -- a regular file write isn't subject
  to the same backpressure race, so this sidesteps the bug at the call site
  rather than depending on an upstream fix.

- 1728fbc: Accept npm 12's `npm pack --json` output (an object keyed by package name) as well as the older array form in the shared `arethetypeswrong` runner, which every consumer's contract uses.

## 0.3.0

### Minor Changes

- 00697c0: Adds the `ApiContract` engine as a new bundled check (`contract.ts`'s own
  `ApiContract`, exported for external consumption at
  `internal-package-contract/checks/api-contract`): diffs every consumer target's
  real, current public API (API Extractor diffing + TypeChecker assignability
  probing, generalized over the consumer's own `typedoc.json` entry points)
  against its committed baseline, and fails when the branch's Changesets
  under-declare the resulting semver bump. Ported from `repo-contract`'s own
  previously-duplicated `checks/api-contract.ts`, adapted for a
  Changesets-declared bump instead of a Conventional-Commits-declared one, and
  for a consumer with several independent public entry points instead of one.

  Also adds two smaller writer checks to `contract.ts`: `ApiDocsReport` (keeps a
  consumer's committed `docs/api-report/` in sync with `docs:api:report`) and
  `ReadmeExample` (keeps a consumer's README example prose in sync with its own
  example CLI output, skipped when the consumer defines no
  `verify:readme-example` script). `internal-package-contract/checks/npm-script`
  (the generic `npmScriptCheck` factory both of these -- and `ApiDocsReport`
  specifically -- are built from) is now exported too, so a consumer with its
  own bespoke contract config (like `repo-contract`) can compose the same
  building block directly instead of duplicating it.

- 6555ffa: Adds a new reusable `api-baseline-sync.yml` workflow: regenerates a consumer's
  committed `ApiContract` baseline (`.repo-contract/api-contract/*/baseline.*`)
  on its Changesets "Version Packages" PR branch, via `npx internal-package-contract
update-baseline`, and commits it back -- the generic counterpart to the
  bespoke `api-baseline.yml` every consumer used to hand-roll around its own
  `contract:baseline` script. Also adds `repo-contract` to `consumers.json`,
  so it now receives a dependency-pin-bump PR on future releases like every
  other consumer.

## 0.2.2

### Patch Changes

- 5c18493: `release-npm-changesets.yml` now dispatches the consumer's own `ci.yml` on the release PR's branch
  right after `changesets/action` creates or updates it. `changesets/action` pushes that branch with
  the default `GITHUB_TOKEN`, which GitHub deliberately never lets trigger `push`/`pull_request`-based
  workflows (an anti-recursion guard) -- confirmed directly against real Release PRs across two
  consumers this session, each sitting with zero CI checks until a human manually pushed a real commit
  to unstick it. `gh workflow run` is explicitly exempted from that restriction, and its run's checks
  attach to the branch's head SHA exactly as a normal `pull_request` run's would, so a consumer's
  required status checks are already green by the time a human reviews the PR.

## 0.2.1

### Patch Changes

- a919691: Fixes `release-npm-changesets.yml` (the reusable workflow consumers like
  `data-cap`/`env-cap` call for their npm-publishing releases) to give
  `changesets/action` a Conventional-Commits-compliant commit/PR title
  (`chore: version packages` instead of the default `"Version Packages"`).
  A consumer's own `commits` check (bundled from this package) was failing
  the resulting bot commit on `origin/main..HEAD` for exactly this reason,
  confirmed directly against a real Release PR. This is the reusable
  workflow's counterpart to the same fix already applied to this repo's own
  non-publishing `release.yml` in #11.

## 0.2.0

### Minor Changes

- c001355: Adds a new `BranchProtection` check (28 total) plus init-time GitHub ruleset
  setup -- `internal-package-contract init` now idempotently configures the
  default branch to block deletion, block force-pushes, and require every
  merge to go through a pull request, and the same state is verified on every
  `npm run contract` going forward. Fixes the self-contract Mutation
  regression in `checks/coverage.ts`. Adds `CODEOWNERS`/`SECURITY.md`/
  `CONTRIBUTING.md` templates (scaffolded by `init`, and adopted by this repo
  itself). Fills in missing `package.json` metadata (`repository`, `homepage`,
  `bugs`, `author`, `keywords`). Drops the `.`/`./contract` exports map
  entries, which never worked from a real installed `node_modules` tree and
  nothing in the fleet used -- the CLI is the one supported entry point. Adds
  a Windows CI leg for `bin/init.mjs`'s path/file-I/O and git-hook wiring.
  Hardens four checks (`coverage`, `accessibility`, `github-actions`,
  `mutation`) to give clear, actionable results for a genuinely brand-new
  consumer package instead of a vague failure or a false pass. Fixes a
  pre-push hook bug where an absolute-path `file:` dependency's symlink could
  make a consumer's `git push` run this repo's own self-tests instead of its
  own.
