# Security policy

## Reporting a vulnerability

Report privately via a
[GitHub security advisory](https://github.com/MaverickCER/internal-package-contract/security/advisories/new).
If that form is unavailable, open a public issue that says only "requesting a private security contact", with no
details. A maintainer will follow up. Do not disclose the substance of a suspected vulnerability in a public
issue before it has been triaged.

## Disclosure

This section is maintainer policy; no mechanism enforces it. Reports are handled in private until they can be
disclosed without helping an attacker. A report is acknowledged, assessed and prioritised by severity,
exploitability and impact. Acknowledgement does not mean it is accepted as a vulnerability or that a fix can be
provided.

When a fix is available, a security advisory is published on this repository. It names:

- the affected versions;
- the patched version;
- the severity;
- what a user can do if they cannot upgrade at once;
- whether exploitation is known.

The advisory does not publish a working exploit before other systems' owners have had time to update. If a
vulnerability is being exploited, or a fix cannot be released promptly, users are warned and given mitigations
first. Resolved advisories stay public.

## Distribution, and the threat model that follows from it

This package is published to npm as `@maverickcer/internal-package-contract`. `.github/workflows/release.yml`
publishes each release with provenance through the trusted publisher on npmjs.com once the owner sets the
`NPM_PUBLISH` repository variable (`test/own-release-workflow.test.ts`). Until then the owner publishes by hand;
`publishConfig` sets public access, and npm adds provenance only to a publish from CI. It is also the
publishing pipeline of the whole fleet.
Every consumer calls the reusable workflow `.github/workflows/release-npm-changesets.yml`, with
`id-token: write`, to publish to npm with provenance. Anyone who can change that workflow on the commit a
consumer pins can publish that consumer. So:

- **Consumers pin by commit**. A consumer's `uses:` of a workflow here is pinned to a full commit SHA. The
  release tag goes in a trailing comment. The consumer installs this package from npm (`init` writes a `^x.y.z`
  range) and its `package-lock.json` records the release installed; a GitHub install records the commit instead.
  `PinConsistency` fails the consumer's `contract` job when the workflow pins and the lockfile name different
  releases or a workflow pin is not a full SHA (`test/pin-consistency.test.ts`). It does not check that the SHA is on this repository's default
  branch. `dependency-pin-sync.yml` moves both pins in one pull request in the consumer and merges it only when the
  consumer's CI passes on it and the consumer's ruleset allows the merge. A new pin is therefore judged by the
  consumer's own gates, not something this repository can push.
- **The job that holds the npm identity runs no repository code**. The release is three jobs
  (`test/release-workflow.test.ts`). `version` can write to the repository and holds no npm identity. `build`
  is read-only, installs with `--ignore-scripts` and does run repository code, the package's own `verify`
  script, without credentials. `publish` holds the npm identity but checks out and installs nothing. It
  publishes the exact tarball `build` produced with a version-pinned npm.
- **A tree that never passed its contract is not published**. The `build` job requires that a workflow run on
  a commit with exactly this tree finished a job named `contract` with success, and `required` where the run
  has it. A commit that bypassed the ruleset is therefore published only after a run on its tree passes.
- **Branch protection is part of the model**. The `main` ruleset of this repository requires pull requests,
  resolved review threads and the `contract`, `self-check` and `windows-smoke` status checks (strict). It
  requires two approvals including a code owner's, a push dismisses earlier approvals, and the admin role can
  bypass it by pull request. `self-check` passes only when `contract`,
  `node-floor`, `node-26`, `mutation` and `service-mongodb` all passed (`test/ci-mutation-job.test.ts`); `windows-smoke` runs `npm run check`, `npm test`, the platform-skip gate and the scaffold
  smoke on Windows only. `BranchProtection` verifies deletion, force-push and pull-request rules, the `contract` context (and
  `required`, where the CI workflow defines that job) and thread resolution for every consumer. It does not inspect bypass actors.
- **Tags move only within a major**. The floating `v<major>` tag (`v0` while 0.x) is derived from the version
  being released; a 2.0.0 release creates `v2` and never moves `v1`. The tag ruleset forbids updating or
  deleting `v*.*.*` tags; the floating tag is outside it and can be moved by anyone with write access.

## What this repository enforces on itself, and what it enforces on consumers

This repository runs 39 checks on itself through `npm run contract` (`scripts/run-contract.mjs` against
`repo-contract.config.ts`). Among them:

- dependency vulnerability scanning (`SecurityDeps`, `SecurityDevDeps`);
- secret scanning (`SecuritySecrets`);
- supply-chain review (`SecuritySocket`);
- update time frames for what it ships (`UpdateFrames`);
- branch protection on `main`;
- the open alerts of GitHub's default CodeQL setup (`CodeScanning`).

The config lists each of the 26 standard checks it leaves out and why. Every consumer gets the full standard
through `contract.ts` (`docs/check-reference.md`). Besides the `GITHUB_TOKEN` Actions gives each run, the secrets the workflows
here read are `PIN_SYNC_TOKEN` (pin sync) and `SOCKET_SECURITY_API_KEY` (the `socket` CLI during the contract);
shipped code reads neither.

### Known limits of those checks

- **`SecuritySocket` scores the version that is already published**. A dependency added in a release pull
  request is first scanned after it ships. The pre-publish gates are `SecurityDeps`, `Licenses` and
  `DistNoUrls` on the exact tree being released. Here `repo-contract.config.ts` leaves it out, because this repository ships raw TypeScript with no `dist/`.
- **`SecurityDeps` audits production dependencies** (`npm audit --omit=dev`). For this package those are the
  tools it runs in a consumer's repository, so an advisory in one fails unless `.repo-contract/exceptions/security-deps.json`
  holds a complete record for it, and a critical one always fails (`test/security-deps.test.ts`). The development
  tooling is covered by `SecurityDevDeps` (a critical advisory fails; a lower one fails once it is past its time frame) and Dependabot.
- **`CodeRabbit` runs where its CLI is installed**. In CI the review is the GitHub App's. Its findings gate a
  merge through required review-thread resolution on the ruleset, not through the CLI.
- **`CodeScanning` reads the alerts of the ref being built**. An alert open on `main` only is invisible to a
  pull request.

## Dependency remediation time frames

A third-party component the package ships, one of the `dependencies` users install with it, is updated, replaced
or removed within these times when it has a published vulnerability advisory. Each time is counted from the day the
advisory is published.
An advisory whose severity is not given is held to the high time frame.

| Severity | Time to remediate                |
| -------- | -------------------------------- |
| Critical | Before the next merge; no waiver |
| High     | 14 days                          |
| Moderate | 30 days                          |
| Low      | 90 days                          |
| Info     | 90 days                          |

A finding with no exception record fails `SecurityDeps` at once. A record names the advisory's `published` day, and
`SecurityDeps` stops accepting it the day after its time frame ends, so the contract fails until the component is
updated, replaced or removed.

Without an advisory, a shipped dependency is updated within these times, counted from the day the update is
published on npm. `UpdateFrames` enforces both for the dependencies IPC ships (`scripts/update-frames.mjs`;
`test/update-frames.test.ts`):

- a patch or minor release of the installed major: within 90 days;
- a new major, as npm's `latest` tag names it: within 180 days, or declined with a reason in
  `.repo-contract/declined-updates.json`. A decline covers that one major; the next one sets a new deadline.

`SecurityDeps` enforces the advisory table for what `npm audit --omit=dev` reports in what users install.
Development tooling is not shipped. `SecurityDevDeps` fails a critical advisory in it at once, and holds every
other one to the advisory table above, counted from the day it first saw an advisory on that package. A wider range
or a changed severity keeps that day. The day is kept in `.repo-contract/dev-advisories.json`, which is committed so
CI counts from the same day; a day there that is not a real date, or is after today, fails the check.

## Advisories in development tools

`npm` applies `overrides` only in the root project. The overrides in this package's `package.json` leave no
advisory copy in its own lockfile; a package that installs it gets none of those overrides. Its `npm audit` lists the advisories
below, all in tools this package runs at development time. None is in code a package ships. Each row names the
tool it enters through, what that tool does with the affected code, and the release that fixes it.

| Copy                    | Severity | Advisories                                                                         | Enters through                                                                                                       | Reachable? Where it is used                                                                                                                                                                                                                                                                                | Fixed in                                              |
| ----------------------- | -------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| glob 13.0.7             | moderate | GHSA-qxr8-q827-836c, GHSA-ph72-6qx5-m2gq                                           | `linkinator` 8.1.0                                                                                                   | No. The advisories are in glob's `ignore` and `includeChildMatches` options. `linkinator` calls `glob(fullPath)` with no options (`build/src/options.js`, line 105).                                                                                                                                       | glob 15.0.5                                           |
| minimatch 10.2.6, 9.0.9 | moderate | GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4                                           | `@stryker-mutator/core`, `linkinator`, `@danibram/crap4ts` (via `ts-morph`), and the optional peer `typedoc` 0.28.20 | Only with the repository's own patterns: file globs in its configuration and tsconfig. No pattern comes from outside the repository.                                                                                                                                                                       | minimatch 11.0.8 (11.0.25 for the advisories in 11.x) |
| qs 6.15.1               | moderate | GHSA-q8mj-m7cp-5q26, GHSA-x5fp-wj9c-mxmx, GHSA-4mjr-xmp4-gh2g, GHSA-6pq8-jhm2-2vcw | `@stryker-mutator/core`, through `typed-rest-client`                                                                 | No. Stryker reaches `typed-rest-client` only in `stryker init` and its dashboard reporter, and `typed-rest-client` calls `qs` only to build a query string from `queryParameters` (`Util.js`, line 63), which neither passes. This package never runs `stryker init` and configures no dashboard reporter. | qs 6.16.1                                             |
| semver 7.7.4            | moderate | GHSA-rfgr-cjwv-66j6                                                                | `@microsoft/api-extractor` 7.61.2                                                                                    | Only with the repository's own data: the keys of its `package.json` `typesVersions` (`lib-esm/analyzer/PackageMetadataManager.js`, line 99) and TypeScript's version.                                                                                                                                      | semver 7.8.6                                          |
| katex 0.16.47           | low      | GHSA-238p-pmpm-9mq7                                                                | `markdownlint-cli2`, through `micromark-extension-math`                                                              | No. `markdownlint` uses the math syntax extension to parse (`lib/micromark-parse.mjs`, line 73). Only the extension's HTML output (`lib/html.js`) loads katex, and `markdownlint` renders no HTML.                                                                                                         | katex 0.18.2                                          |

`SecurityDevDeps` in a package that installs this one counts these advisories like any other: it holds each to the
time frames above, from the day it first sees it. To clear them, add overrides to the package's own `package.json`,
each scoped to the tool its copy comes through:

```json
{
  "overrides": {
    "linkinator": { "glob": "^15.0.5", "minimatch": "^11.0.25" },
    "@stryker-mutator/core": { "qs": "^6.16.1", "minimatch": "^11.0.25" },
    "@danibram/crap4ts": { "minimatch": "^11.0.25" },
    "typedoc": { "minimatch": "^11.0.25" },
    "@microsoft/api-extractor": { "semver": "^7.8.6" },
    "markdownlint-cli2": { "katex": "^0.18.2" },
    "pa11y": { "puppeteer": "npm:puppeteer-core@^25.19.0" }
  }
}
```

Keep each one scoped: an override at the top level reaches every tool in the tree. With exactly these overrides, a
package's install holds none of the five copies above. Remove an override when its tool takes the fixed release.

The `typedoc` line needs the `typedoc-minimatch` plugin. TypeDoc 0.28 calls minimatch's `matchOne`, which minimatch 11
makes private, and stops without it. The bundled `./config/typedoc` lists the plugin. A `typedoc.json` with a `plugin`
list of its own adds `@maverickcer/internal-package-contract/config/typedoc-minimatch` to that list first.

The `pa11y` line is for the install, not an advisory. `pa11y` depends on `puppeteer`, whose install script downloads a
Chrome into every package that installs this one. `puppeteer-core` is the same library without that download.
`Accessibility` uses the Chrome the machine has, or fetches the pinned one when it runs (MIGRATING.md, "`Accessibility`
fetches Chrome when none is installed").

This package's own `package.json` has exactly the overrides above, so its own runs install what a package that copies
them installs.

`test/security-recipe.test.ts` fails when this section and `package.json` disagree.

A package whose `package-lock.json` was written before it added these overrides keeps the copies that lock names.
Measured on 0.22.0-interim.5: after adding the overrides, `npm install`, `npm update` of the five affected packages or
of the five tools, and a new `node_modules` from the same lock each left `npm audit` at seven moderate advisories and
`npm ls` at four invalid minimatch copies. These two commands cleared both, and every tool above ran:

```sh
npm install
npm update
```

`npm update` with no names moves every dependency to the newest release its range allows, not only the five copies.
Read the diff of `package-lock.json` before committing it. At each release, `npm run test:release` runs
`test/release/overrides-recipe.release.ts`, which runs these commands as written on a package with an older lock and on a new one, then runs `npm audit`, `npm ls` and
each tool above.

## Cryptography

internal-package-contract (IPC) holds no key, certificate or password, and encrypts nothing. Every cryptographic call
in its checks, scripts and runtime copies is a `node:crypto` call in one of the files below. The security test kit
under `security/` is listed in the next section. `test/asvs-source.test.ts` fails when a file
outside this table calls a hash, MAC, signature, key-derivation or random-value function, and when shipped source
hashes with anything but SHA-256, encrypts, or sets a TLS option.

| File                                     | What                       | What it is for                                                |
| ---------------------------------------- | -------------------------- | ------------------------------------------------------------- |
| `scripts/run-generated.mjs`              | SHA-256, hex               | Tree fingerprint before and after a generator runs            |
| `scripts/suppressions-scan.mjs`          | SHA-256, hex               | The id of a suppression record                                |
| `scripts/coderabbitai/registry.ts`       | SHA-256, hex               | The id of a CodeRabbit finding record                         |
| `scripts/mutation/memo.mjs`              | SHA-256, hex               | The key under which a mutation result is reused locally       |
| `scripts/network-guard.mjs`              | SHA-256, hex               | The file name of a network answer cached for one day          |
| `scripts/actionlint/fetch.mjs`           | SHA-256, hex               | Whether the actionlint archive and binary are the pinned ones |
| `scripts/write-file-atomic.mjs`          | Random UUID                | A unique name for the temporary file a write renames          |
| `scripts/verify-release/run.mjs`         | SHA-256, hex               | Whether a published file matches the tagged one               |
| `scripts/api-contract/baseline-store.ts` | SHA-256, hex; `randomUUID` | A baseline's identity; a temporary file's name                |
| `scripts/page-policy.mjs`                | SHA-256, base64            | The generated pages' Content-Security-Policy hashes           |
| `scripts/chrome/fetch.mjs`               | SHA-256, hex               | Whether a fetched Chrome's executable is the checked one      |

`repo-contract`, which runs every check, uses SHA-256 for mutation record ids, its affected-scope cache keys and its
evidence digests, and `randomBytes` and `randomUUID` for temporary file names.

Each hash names content; none authenticates anyone or keeps anything secret. A suppression or CodeRabbit record is
matched to its finding by id, so those ids keep the full digest. A record with the 12-hex id of an earlier release
matches only when that id starts the full digest of the same finding, and is rewritten to the full id the next time
its registry is written. A mutation record's id ends in 12 hex characters of `repo-contract`'s digest
(`checks/mutation.ts`). That id is a label: the record is matched by its file, mutator, original and replacement
text, never by the id.

**Moving to a new algorithm.** The algorithms a quantum computer breaks outright are public-key ones. IPC's checks
and scripts use none, and the test kit's RSA and ECDSA keys live only for one test and protect nothing; against a quantum search, SHA-256 keeps about 128 bits of preimage resistance. If SHA-256 is withdrawn, each
SHA-256 row above is one or two `createHash` calls to change; the random-value rows do not change. Changing one changes the ids it
writes: suppression and CodeRabbit records then need their ids rewritten, API baselines are regenerated with
`update-baseline`, and mutation results are recomputed on the next run. The test above fails when a new call
appears outside the table.

## Cryptography in the security test kit

The security test kit under `security/` runs only in a package's own tests, where it builds attack inputs. Its
cryptographic calls are in the files below. `test/asvs-source.test.ts` fails when another kit file calls cryptography,
and when this table names a file that does not.

| File                                  | What                                                                                              | What it is for                                                                                                     |
| ------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `security/tokens/jwt.ts`              | Web Crypto RSASSA-PKCS1-v1_5 (2048-bit) and ECDSA P-256 key pairs and signatures; 32 random bytes | Throwaway keys, made in memory for one test and never written, that sign the forged tokens a JWT attack test sends |
| `security/tokens/encode.ts`           | SHA-256 (Web Crypto digest)                                                                       | HMAC-SHA-256 built by hand, because an empty-key HMAC is what a key-id path attack signs with                      |
| `security/collaborator/hostile.ts`    | Random UUID                                                                                       | A unique marker, so a test can tell its own planted secret apart                                                   |
| `security/files/confinement.ts`       | Random UUID                                                                                       | Unique marker file names for the confinement probes                                                                |
| `security/serialization/untrusted.ts` | Random UUID                                                                                       | Unique markers inside the hostile documents a parser test feeds in                                                 |

## Outbound connections

Shipped code makes two HTTP requests itself, both through `scripts/network-guard.mjs`. `SiblingRanges` asks the
registry for each sibling's dist-tags. `GithubActions` downloads the pinned actionlint archive from GitHub's release
page. `test/asvs-source.test.ts` fails on any other caller. The other checks below start a tool that does.
Each credential comes from the environment the consumer passes in or from the tool's own sign-in, and each
workflow here reads it from the secrets store (`test/workflow-permissions.test.ts`).

| Check or command                  | Tool and host                                                                                                                                                                                                       | Credential, and without it                                                                              | Limits                                                                                                                                                                                              | When it cannot connect                                                                                                                  |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `SecuritySocket`                  | `socket` CLI to Socket; `npm view` to the npm registry                                                                                                                                                              | `SOCKET_SECURITY_API_KEY` or `socket login`; without one it degrades as `SecuritySocket:no-key`         | A rate-limited score is retried 3 times, waiting `SOCKET_SCORE_RETRY_WAIT_MS` (10 s unless set) and doubling it each time; 2 calls at once, 0.5 s apart, 2 minutes each; scores are cached for 24 h | A refused key, rate limit or network error fails                                                                                        |
| `UpdateFrames`                    | `npm view` to the npm registry, once per shipped dependency                                                                                                                                                         | npm's own configuration, which may send the registry token it holds                                     | 4 lookups at once, 2 minutes each; stopped after 10 minutes                                                                                                                                         | Degrades as `UpdateFrames:lookup`                                                                                                       |
| `SecurityDeps`, `SecurityDevDeps` | `npm audit` to the npm registry                                                                                                                                                                                     | npm's own configuration, which may send the registry token it holds                                     | Output up to 64 MiB (`SecurityDevDeps`)                                                                                                                                                             | Output that is not JSON fails                                                                                                           |
| `BranchProtection`                | `gh api` to the GitHub API                                                                                                                                                                                          | `gh auth login`, or `GH_TOKEN` in Actions; without one it degrades as `BranchProtection:gh-unavailable` | One request for the default branch, one for the ruleset list, one per ruleset; 4 calls at once, 0.25 s apart, 30 s each                                                                             | A failed call degrades; a ruleset whose detail cannot be read is skipped, so the check then reports the branch as unprotected and fails |
| `CodeScanning`                    | `gh api` to the GitHub API                                                                                                                                                                                          | As above; in CI a missing `GH_TOKEN` fails                                                              | 100 alerts a page, at most 1000 pages by default; reaching the cap fails; 4 calls at once, 0.25 s apart, 30 s each; a page is cached for the UTC day and the commit                                 | 401 and 403 fail; scanning off or no remote degrades                                                                                    |
| `SiblingRanges`                   | `fetch` of `<registry>/-/package/<name>/dist-tags`, once per sibling package.json names; https only                                                                                                                 | None sent; no .npmrc or npm configuration is read                                                       | 4 calls at once, 0.1 s apart, 30 s each; a rate limit is waited out up to 2 minutes; an answer is cached for the UTC day outside CI and outside a release run; stopped after 5 minutes              | Not verified (`registry-unreachable`); fails in a release run                                                                           |
| `DocsLinks`                       | `linkinator` crawls README.md and `docs/`, following each https link to a public domain name                                                                                                                        | None sent                                                                                               | 30 s a request, 4 at once, 3 retries; follows up to 20 redirects; a link that answered is not requested again that UTC day                                                                          | A broken local link fails; an unreachable external one degrades per URL                                                                 |
| `GithubActions`                   | `fetch` of the pinned actionlint archive from github.com releases, once per version and platform; its SHA-256 is checked against the release's checksums file before it is unpacked                                 | None sent: the run script gets no token (`inheritEnv: false`)                                           | Cached in `node_modules/.cache/internal-package-contract/actionlint`, or `IPC_ACTIONLINT_CACHE`; the binary is checked again before every run; `ACTIONLINT_BIN` skips the download                  | The check fails                                                                                                                         |
| `Accessibility`                   | `@puppeteer/browsers` downloads the pinned Chrome for Testing build from storage.googleapis.com, only when no Chrome is found; its SHA-256 is checked against the value this package recorded before it is unpacked | None sent                                                                                               | Once per build and platform; cached in `node_modules/.cache/internal-package-contract/chrome` and reused while the executable's SHA-256 is unchanged; `IPC_CHROME_FETCH=0` turns it off             | The check degrades as `Accessibility:no-chrome`                                                                                         |
| `PackedConsumer`                  | `npm install` of the packed tarball, from the npm registry                                                                                                                                                          | npm's own configuration, which may send the registry token it holds                                     | Install scripts off                                                                                                                                                                                 | Degrades as `PackedConsumer:install`                                                                                                    |
| `QuickStart`                      | Whatever the README's quick-start commands reach                                                                                                                                                                    | None added                                                                                              | 300 s for the commands, 120 s for packing                                                                                                                                                           | A network error code degrades as `QuickStart:network`                                                                                   |
| `CodeRabbit`                      | `coderabbit` CLI sends the diff to CodeRabbit; not run in CI                                                                                                                                                        | The CLI's sign-in; without the CLI it degrades as `CodeRabbit:unavailable`                              | 10 minutes, output up to 32 MiB                                                                                                                                                                     | Degrades                                                                                                                                |
| `init`, `upgrade`                 | `git ls-remote` to github.com and `npm install` to npm; with `init --github`, `gh api` writes rulesets                                                                                                              | The user's git, npm and `gh` sign-ins; rulesets are written only with `--github`                        | 2 minutes a git query, 15 minutes a step                                                                                                                                                            | Reported, and the command stops                                                                                                         |
| `audit-pins`                      | `gh api` compares each pinned commit with its tag on the GitHub API                                                                                                                                                 | The user's `gh` sign-in                                                                                 | 2 minutes and 16 MiB of output a call                                                                                                                                                               | A failed call reports the pin as blocked                                                                                                |
| `env --rotation-issue`            | `gh issue` and `gh label` on the repository's GitHub issues                                                                                                                                                         | The user's `gh` sign-in                                                                                 | 2 minutes a call                                                                                                                                                                                    | Reported in its output; the command exits 0, so a reminder never fails the run                                                          |

`SecuritySocket`, `BranchProtection` and `CodeScanning` make their calls through
`scripts/network-guard.mjs` (`test/network-guard.test.ts`). It holds each host to the rate above, waits out an HTTP 429 or
a spent GitHub quota (`Retry-After`, then `x-ratelimit-reset`, then a doubling backoff) and retries, so a call is
deferred and never skipped, and stops a request that outlasts its time limit with a message that names the host and
the next step. `SecuritySocket` and `CodeScanning` keep an answer for the UTC day, and `DocsLinks` a link that answered, in `node_modules/.cache/internal-package-contract/` (directory
0700, files 0600, each written to a temp file and renamed), so parallel runs on one day share one request. A failed
request is never kept. In CI the cache is off, and `IPC_NETWORK_CACHE=off` turns it off anywhere.

`UpdateFrames` also calls `gh api` on the GitHub API once per Action the workflows pin, signed in as `BranchProtection` is. `report --comment` calls `gh api` on one pull request's comments, and `verify-release` runs `npm pack` against the registry and `git show` on the tag. Each call stops at the same limit as an npm lookup.

A degraded result fails a `--strict` run, the CI default, until `.repo-contract/exceptions/environment.json`
records why it is acceptable there (`test/degradations.test.ts`). Every check in the table but `Accessibility` has a
time limit.
`QuickStart` and `CodeRabbit` keep the ones shown; each other check is stopped after 5 minutes
(`BranchProtection`), 10 (`GithubActions`, `SecurityDeps`, `SecurityDevDeps`, `UpdateFrames`), 15 (`CodeScanning`,
`PackedConsumer`) or 30 (`DocsLinks`, `SecuritySocket`), and then degrades as `<Check>:timeout`
(`test/time-limits.test.ts`). The `init`, `upgrade`, `audit-pins` and `env` commands stop a git or `gh` query
after 2 minutes and an install step after 15, and report it as not finished (`scripts/command-limits.mjs`;
`test/init-existing-exact.test.ts`, `test/upgrade.test.ts`, `test/github-gh-client.test.ts`). `--skip <Check>` leaves out any check.

`DocsLinks` is the one check that requests hosts named in the repository's own documents, which a pull request can
change. `QuickStart` runs the README's commands, which reach whatever they name (the table above).
It requests only the local server linkinator starts for the crawl and https URLs on the default port of a public
domain name whose every address is public, and each redirect target passes the same rule before it is followed
(`scripts/docs-links-args.mjs`, `test/docs-links-args.test.ts`). An IP address, `localhost`, a single-label name, a
private or special-use suffix (`.local`, `.internal`, `.home.arpa`, `.lan`, `.test`, `.example`, `.invalid`), a name
that resolves to a private, loopback, link-local or other special-purpose address, another scheme or port, and a URL
with credentials are not requested; the result names each one. The name is resolved again when linkinator connects,
so a DNS server that answers differently the second time is not stopped: the rule narrows what a document can
reach, and a CI runner that must not reach a host needs a network rule of its own.

## What it writes, and how each kind is protected

Nothing here is encrypted at rest: each kind is either never written, kept on the machine that made it, or
committed to be public. Access is the file system's, except where the table says otherwise.

| Kind     | What                                                                                                                           | Where                                                                                                  | Kept for                                                                                    | Protection                                                                                                                                                                                                                               |
| -------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Secret   | Tokens and keys in the environment: any variable whose name holds TOKEN, SECRET, PASSWORD, PASSPHRASE, KEY, CREDENTIAL or AUTH | Never written                                                                                          | Not kept                                                                                    | Each value of 8 or more characters is replaced by `[redacted NAME]` in every log, report, step summary and console line a run writes (`scripts/redact.mjs`; `test/contract-run-exact.test.ts`).                                          |
| Internal | Each check's command, arguments and output; changed-file lists; mutation results with source snippets                          | `reports/contract/`, `reports/`, `coverage/`                                                           | Until the next run, or the end of the run that created them                                 | Not committed. A contract run removes the `reports/` entries and `coverage/` it created, keeping `reports/contract/`. A passing check's log is deleted unless `--logs all`; every log is cleared when a run starts, unless `--logs off`. |
| Internal | Benchmark results with the machine they ran on: CPU model, core count, memory, OS release, Node version, git commit and branch | `.benchmark-local/`; after a merge, CI opens a pull request to `benchmarks/`                           | Until deleted; CI's are kept as history                                                     | `.benchmark-local/` is not committed. CI's results describe the runner, not a person's machine.                                                                                                                                          |
| Internal | Mutation working copies of the source, and the two patched files of `@stryker-mutator/vitest-runner`                           | `.stryker-tmp/`, `node_modules/`                                                                       | `.stryker-tmp/` until the end of the contract run; the patched files until the next install | Not committed.                                                                                                                                                                                                                           |
| Internal | The packed tarball and the empty project `PackedConsumer` installs it into                                                     | The system temporary folder                                                                            | Deleted when the check ends                                                                 | Created with a random name by `mkdtemp`. `QuickStart`'s project is made and removed by `repo-contract`.                                                                                                                                  |
| Internal | The verified actionlint binary                                                                                                 | `node_modules/.cache/internal-package-contract/actionlint`, or the folder `IPC_ACTIONLINT_CACHE` names | Until deleted                                                                               | Its SHA-256 is checked against the pinned value before every run; a changed copy is not run.                                                                                                                                             |
| Internal | The fetched Chrome for Testing build, and the SHA-256 of its executable                                                        | `node_modules/.cache/internal-package-contract/chrome`                                                 | Until deleted                                                                               | The archive's SHA-256 is checked before it is unpacked, and the archive deleted; on macOS the app's code signature is checked too. A copy whose executable changed is fetched again.                                                     |
| Internal | Socket scores: package, version and alerts                                                                                     | `~/.cache/ipc-socket-score-cache/`, or the folder `IPC_SOCKET_CACHE_DIR` names                         | 24 h, or `IPC_SOCKET_CACHE_TTL_HOURS`                                                       | The folder is created 0700 and each file 0600. A folder another user can write to, or one you do not own, is not used. `IPC_SOCKET_CACHE=off` turns the cache off.                                                                       |
| Public   | Exception records, API baselines, generated documents                                                                          | `.repo-contract/`, `docs/`, README regions                                                             | As long as the repository                                                                   | Committed and reviewed like code. A record can copy an advisory's or a finding's summary into the repository.                                                                                                                            |

## Components and features that need care

- **`pa11y` with Chrome** runs the system Chrome with its sandbox off, because a GitHub runner's AppArmor profile
  stops the sandbox. It is pointed only at the repository's own built pages, four at a time; what a page itself loads is that page's.
- **`esbuild`** runs its install script to fetch its native binary; `allowScripts` in package.json names it.
- **`Mutation`** runs the package's own tests against changed copies of its code, and patches two files of the
  installed `@stryker-mutator/vitest-runner` before it starts (`scripts/stryker-vitest5-compat.mjs`).
- **`QuickStart`** runs the README's quick-start commands in a shell, in an empty project that holds only a
  package.json and the packed tarball. It is off unless a package turns it on by name.
- **`CodeRabbit`** sends the working diff to CodeRabbit's service.
- **`init --github`** writes GitHub rulesets through `gh`; without `--github`, `init` leaves them alone.

## The generated pages

The landing page, the one-page brief and the benchmark page are static HTML. They are meant to be served over
HTTPS, as GitHub Pages serves them, and they expect a browser to apply the policies they set in `<meta>` tags:

- a Content-Security-Policy of `default-src 'none'` that allows only the page's own files and, by SHA-256 hash,
  its inline script and style (`scripts/page-policy.mjs`);
- a referrer policy of `no-referrer`, so a link off the page sends no address.

They load nothing from another site and use no plugin (`test/site-render.test.ts`,
`test/benchmark-render-page.test.ts`). A browser that ignores those tags shows the same page with no policy, so
the pages hold no data a policy would have to protect. HSTS and other response headers are the host's to set.

## Supported versions

Only the latest release is supported; there is no long-term-support branch. This is policy, not a mechanism.
