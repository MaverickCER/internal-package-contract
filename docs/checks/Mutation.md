<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# Mutation

For a maintainer whose `contract` run reports `Mutation` and wants to know what it reads and why it fails.

Every Stryker mutant is detected, or a hand-verified record in `.repo-contract/exceptions/mutation.json` covers it. None times out.

## Reads

The package's own `stryker.config.*` when one exists, else the bundled `config/stryker.config.mjs` (Vitest runner, `mutate: src/**`). Also the scope document of the run, and `IPC_MUTATION_REPORT`, `IPC_MUTATION_SHARD` and `IPC_MUTATION_MEMO`. Then `reports/mutation/mutation.json`, which `scripts/run-mutation.mjs` leaves after running Stryker with every mutant forced. Then `.repo-contract/exceptions/mutation.json`.

## Fails when

Fails on any `Survived`, `NoCoverage` or `Timeout` mutant no record covers. Each is listed with file, line, mutator and a before/after snippet; the list is capped. A `Timeout` is never counted as detected: a mutant that removes a loop bound can only hang. `Killed`, `RuntimeError` and `CompileError` count as detected. The score is reported but never gates. Fails when Stryker wrote no report, or one with no mutants. Fails when the registry cannot be loaded, or a record is incomplete. On a full run only, fails when a record matches nothing in the report (stale). With `IPC_MUTATION_REPORT` set, that report is judged instead of mutating; it fails when the change affects no source. Never warns.

## Passes when

None of the conditions above holds.

## Exceptions

Record id `mutation:<file>:<mutator>:<hash of original and replacement>`, with `file`, `mutator`, `original` and `replacement` fields and the version 2 fields. A record matches by source text, never by line, so it goes stale the moment the code around it changes. It can cover `Survived` and `NoCoverage` only, never `Timeout`. No stub is ever written. A record exists because a person applied the mutation by hand and saw the suite fail. Stryker's per-test coverage can still misreport that mutant as surviving.

## Runs where

Runs in the consumer `contract` job and in IPC's own self-contract. The pre-commit hook runs it under `--scope affected`. There it mutates only the changed non-test modules the affected analysis accepts, inside `src/` or not. It passes without running when there are none. The pre-push hook skips it by name. It is `isolated` and declared last: Stryker brings its own worker pool.

## Limits and examples

Limits: Stryker's per-test verdicts are not deterministic, so the same mutant can flip between runs. A narrowed or sharded run cannot say a record is stale. A mutant that flickers to `Timeout` needs a source fix, not a record: a `// Stryker disable` with its reason, or a fail-fast guard.

Example record:

```json
{
  "exceptions": [
    {
      "id": "mutation:src/build/resolution/resolve-package-schema.ts:ConditionalExpression:2f8a1c9e4b7d",
      "version": 2,
      "justification": "Hand-applying this exact mutation fails the \"memoizes\" test; Stryker's per-test coverage still reports it Survived.",
      "file": "src/build/resolution/resolve-package-schema.ts",
      "mutator": "ConditionalExpression",
      "original": "!cached",
      "replacement": "true",
      "ruleBroken": "Every mutant is detected by the suite.",
      "attempted": "A second test for the memoization; Stryker reported the same mutant surviving.",
      "constraint": "Stryker's per-test coverage attribution misses the test that kills it.",
      "whyPreferable": "The test exists and fails under the mutation; the record names it.",
      "residualRisk": "None: the behaviour is covered, only the report is wrong.",
      "revisitWhen": "Stryker is upgraded, or the guarded line changes.",
      "expires": ""
    }
  ]
}
```

## Run it alone

```sh
npx internal-package-contract --checks Mutation
```

**Next:** [Customizing](../customizing.md).
