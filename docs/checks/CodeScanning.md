<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# CodeScanning

For a maintainer whose `contract` run reports `CodeScanning` and wants to know what it reads and why it fails.

Every open GitHub code-scanning alert on this ref is fixed, or sits in development-only code and is rejected by a committed record.

## Reads

The open alerts of the current ref through `gh api`, by way of `scripts/code-scanning-alerts.mjs`. Locally that is a person's `gh` login and the checked-out branch. In CI it is `GH_TOKEN` or `GITHUB_TOKEN`, `GITHUB_REPOSITORY` and `GITHUB_REF`, and the job needs `permissions: security-events: read`. Also package.json `files`, and `.repo-contract/exceptions/code-scanning.json`. A ref with no analysis yet has no alerts, so a fix branch is never blocked by the default branch's open alert.

## Fails when

Fails on any alert in code that builds, runs or ships. Development-only code is `test/`, `tests/`, `examples/`, `benchmarks/`, `docs/`, `.github/`, `scripts/` and the test and config file patterns. Anything package.json `files` publishes is excluded from it. So are the directories a root `action.yml` runs code from (`scripts/github-action/` in env-cap and data-cap). Fails when a development-only alert has an incomplete record. Fails when the registry cannot be loaded or written. Fails when the alerts could not be read: no token, `gh` missing, not signed in, no access, too many pages. Never warns on a finding.

## Passes when

None of the conditions above holds.

## Exceptions

Only for development-only code. The id is `code-scanning:<rule>@<path>`, with `rule` and `path` fields, `exceptionType` `dev-only-not-shipped` and `method` `policy-rule`. The check writes that record fully for each such alert. A shipped alert has no exception. Two degradations exist: scanning not enabled (`CodeScanning:not-enabled`) and no GitHub remote (`CodeScanning:no-remote`). Each warns locally. Under `--strict`, the CI default, each fails unless `.repo-contract/exceptions/environment.json` holds a complete record. The record id is `environment:CodeScanning:<code>`.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.

## Limits and examples

OpenSSF Scorecard findings (tool `Scorecard`) are left out: they rate repository settings and practices, not code, and the Scorecard report already carries them.

Example record (one covers every alert of a rule in a file):

```json
{
  "exceptions": [
    {
      "id": "code-scanning:js/bad-tag-filter@test/build/banner.test.ts",
      "version": 2,
      "justification": "Development-only code (tests, scripts, docs, CI configuration) is never built, run by users or published, so a finding in it cannot reach anyone.",
      "alternatives": "Rewrite the flagged code to satisfy the rule.",
      "remediation": "None needed while the code stays development-only.",
      "method": "policy-rule",
      "exceptionType": "dev-only-not-shipped",
      "ruleBroken": "Every open code-scanning alert must be fixed before merge.",
      "attempted": "Judged by location, not by alert: ...",
      "constraint": "The flagged code only exists to test, document, configure or automate the package; ...",
      "whyPreferable": "Rewriting test and tooling code ...",
      "residualRisk": "None for users, since the file is never built or published.",
      "revisitWhen": "The file is added to package.json `files`, or moves under src/ or bin/.",
      "expires": "",
      "rule": "js/bad-tag-filter",
      "path": "test/build/banner.test.ts"
    }
  ]
}
```

## Run it alone

```sh
npx internal-package-contract --checks CodeScanning
```

**Next:** [Customizing](../customizing.md).
