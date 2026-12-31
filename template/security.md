# Security policy

## Reporting a vulnerability

Report privately through this repository's **Security** tab with **Report a vulnerability**
([how private reporting works](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)).
If that form is unavailable, open a public issue that says only "requesting a private security contact", with no
details. A maintainer will follow up. Please do not disclose the substance of a suspected
vulnerability in a public issue before it has been triaged.

## What this repo's contract already enforces

`npm run contract` runs these on every pull request, and the repository's ruleset requires that job
before a merge:

- Dependency vulnerability scanning (`SecurityDeps`: `npm audit` against a reviewed exception
  list at `.repo-contract/exceptions/security-deps.json`, not silently ignored findings). A critical
  advisory cannot be accepted; any other is accepted only until its remediation time frame ends (below).
- Secret scanning (`SecuritySecrets`, via secretlint).
- Supply-chain review (`SecuritySocket`, via Socket.dev) of the version already published, and the open
  code-scanning alerts of the ref being built (`CodeScanning`).
- A check of the default branch's ruleset (`BranchProtection`). The ruleset must block deletion and
  force-pushes. It must require a pull request with resolved review threads and the `contract` status check, plus
  `required` where the CI workflow defines that job.
  The contract verifies the ruleset; `internal-package-contract init --github` applied it once.
- A published tarball containing only the files `package.json`'s `files` allowlist names (`GitHygiene`
  requires the field; `PackedConsumer` installs the packed tarball and imports every entry point).
- A published manifest that declares every bundled package in `dependencies` (`BundledDependencies`). npm
  publishes an undeclared one as `"*"`, which Socket reports as manifest confusion.

## Dependency remediation time frames

A third-party component with a published vulnerability advisory is updated, replaced or removed within these times,
counted from the day the advisory is published. An advisory whose severity is not given is held to the high time frame.

| Severity | Time to remediate                |
| -------- | -------------------------------- |
| Critical | Before the next merge; no waiver |
| High     | 14 days                          |
| Moderate | 30 days                          |
| Low      | 90 days                          |
| Info     | 90 days                          |

A finding with no exception record fails `SecurityDeps` at once. A record names the advisory's `published` day.
`SecurityDeps` stops accepting it the day after its time frame ends. The contract then fails until the component is
updated, replaced or removed.

Libraries with no advisory are reviewed at least every 90 days. Patch and minor updates go into the next release. A
major update is taken, or declined with a reason in writing, within 180 days of its release.

`SecurityDeps` enforces the table for the advisories `npm audit` reports in what users install. For libraries with
no advisory, `UpdateFrames` enforces the update times once the package adds it with
`internal-package-contract add check UpdateFrames`. The times are 90 days for a patch or minor, and 180 days for a
major or its written decline in `.repo-contract/declined-updates.json`. Without it, the maintainers keep them by hand.

## Supported versions

Only the latest published version receives security fixes. There is no long-term-support branch. This is
policy, not a mechanism.
