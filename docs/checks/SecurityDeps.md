<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# SecurityDeps

For a maintainer whose `contract` run reports `SecurityDeps` and wants to know what it reads and why it fails.

No known vulnerability ships in what users install, unless a committed record accepts it.

## Reads

`npm audit --omit=dev --json` over the lockfile and the registry, and `.repo-contract/exceptions/security-deps.json`. The audit's raw output stays in the evidence; an accepted finding is never stripped from it.

## Fails when

Fails on a `critical` advisory, which no record can accept. Fails on any lower advisory whose record is missing or incomplete. Fails on a record past its remediation time frame: a record names the day its advisory was `published`, and accepts the finding only until that day plus the frame of its severity (REMEDIATION_DAYS: `high` 14 days, `moderate` 30, `low` and `info` 90, `unknown` 14; `createSecurityDepsCheck({ remediationDays })` sets others, as the repo's SECURITY.md documents them). So a component `npm audit` reports in what users install stays only within its documented time frame. Fails on a record whose advisory is gone (stale; delete it). Fails when npm could not check anything, such as when the registry cannot be reached or there is no lockfile. Fails when the audit output is not JSON, and when the exception registry cannot be loaded or written. Never warns.

## Passes when

None of the conditions above holds.

## Exceptions

Record id `security-deps:<package>@<range>` with `package`, `range`, `severity` and `published` (the advisory's publication day, `YYYY-MM-DD`, `""` in a blank stub) fields, the security fields and the version 2 fields. The security fields are `alternatives`, `remediation`, `method` and `exceptionType`, of any type. A blank stub is written for every new finding; the check fails until it is filled in.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.

## Limits and examples

Limits: one finding per vulnerable package, as npm groups them, so one entry can cover several advisories. npm's `--omit=dev` does not always separate a hoisted package from the dev-only paths that reach it. A tooling-only package can therefore surface here. `SecurityDevDeps` audits the rest of the tree. A registry that answers every audit with no advisories, as some private mirrors do, looks the same as one with nothing to report.

Example record:

```json
{
  "exceptions": [
    {
      "id": "security-deps:tar@<6.2.1",
      "version": 2,
      "justification": "Reached only through the publisher's own tooling; no patched release yet.",
      "alternatives": "Replace the dependency that pulls it in.",
      "remediation": "Upgrade as soon as a patched release exists.",
      "method": "independent-human-review",
      "exceptionType": "scheduled-remediation",
      "package": "tar",
      "range": "<6.2.1",
      "severity": "high",
      "published": "2026-12-20",
      "ruleBroken": "No known vulnerability ships in what users install.",
      "attempted": "An `overrides` entry; the dependency's own version range rejects it.",
      "constraint": "The patched release is not published yet.",
      "whyPreferable": "A tracked, dated exception beats removing the feature that needs the dependency.",
      "residualRisk": "The advisory's path traversal, in a dependency users install.",
      "revisitWhen": "A patched release is published.",
      "expires": "2026-12-31"
    }
  ]
}
```

## Run it alone

```sh
npx internal-package-contract --checks SecurityDeps
```

**Next:** [Customizing](../customizing.md).
