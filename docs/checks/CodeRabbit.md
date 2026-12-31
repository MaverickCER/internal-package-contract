<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# CodeRabbit

For a maintainer whose `contract` run reports `CodeRabbit` and wants to know what it reads and why it fails.

An AI review of the change. Its findings are advice, and its non-execution is recorded.

## Reads

`CI`; git's answer on a detached `HEAD`, uncommitted edits and `origin/main`; and `.repo-contract/exceptions/coderabbit.json`. Then the event stream of `coderabbit review --agent`, with `--uncommitted`, or `--committed --base <ref>` on a clean tree. All through `scripts/coderabbitai/review.ts`. The `coderabbit` CLI is not a dependency of this package; it is installed per machine.

## Fails when

Fails only when the registry cannot be loaded, reconciled or re-validated. Fails when the evidence's findings and records do not correspond one to one, or when the script itself crashed. Everything else warns: an incomplete record, a stale record, a review that errored, a review that did not run. A review of the same diff is worded differently each time, so a finding never stops a commit.

## Passes when

None of the conditions above holds.

## Exceptions

Record id `coderabbit:<file>:<severity>:<hash>` with `file`, `severity` and `summary` fields, the security fields and the version 2 fields. A blank stub is written for a new finding once a review ran. `exceptionType` may not be `validated-false-positive`, and `method` may not be `mechanical-reverification`: no tool can re-run an AI finding. Two degradations exist. `CodeRabbit:not-applicable`: `CI` is set, and the GitHub App reviews the pull request. `CodeRabbit:unavailable`: no usable CLI. Each warns locally. Under `--strict`, the CI default, each fails unless `.repo-contract/exceptions/environment.json` holds a complete record. The record id is `environment:CodeRabbit:<code>`.

## Runs where

Runs in the consumer `contract` job and in both git hooks. It is declared late among the readers and not isolated: it waits on the network, not on CPU. IPC's own self-contract leaves it out: the review bot is configured per consumer repository.

## Limits and examples

Example record:

```json
{
  "exceptions": [
    {
      "id": "coderabbit:src/build/resolve.ts:major:7c1e9a4f2b03",
      "version": 2,
      "justification": "The suggested early return would skip the cache write this function exists to perform; verified against the \"memoizes\" test.",
      "alternatives": "Restructure the function so the cache write is unconditional.",
      "remediation": "None planned; the current shape is intentional and documented.",
      "method": "independent-human-review",
      "exceptionType": "accepted-risk",
      "file": "src/build/resolve.ts",
      "severity": "major",
      "summary": "Consider returning early when the cache already holds a value.",
      "ruleBroken": "A CodeRabbit finding is adopted or its rejection is recorded.",
      "attempted": "The early return was tried; the memoization test failed.",
      "constraint": "The cache write must happen on every call that computes a value.",
      "whyPreferable": "Keeping the write unconditional keeps the memoization test meaningful.",
      "residualRisk": "None; the reviewer's concern was readability, not behaviour.",
      "revisitWhen": "The function is rewritten or the cache is removed.",
      "expires": ""
    }
  ]
}
```

## Run it alone

```sh
npx internal-package-contract --checks CodeRabbit
```

**Next:** [Customizing](../customizing.md).
