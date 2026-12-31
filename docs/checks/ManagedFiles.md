<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# ManagedFiles

For a maintainer whose `contract` run reports `ManagedFiles` and wants to know what it reads and why it fails.

The files this package owns in a consumer still mean what the standard's copies mean.

## Reads

The consumer's release, pin-sync, env-rotation and Scorecard workflows, its Changesets config, and every managed copy it enrolled. `scripts/check-managed-files.mjs` and `scripts/managed-files/inspect.mjs` compare them with this package's templates. When something differs, also `.repo-contract/exceptions/managed-files.json`. Wording, comments and the pinned commit are ignored. Every other scaffolded file belongs to the consumer and is never judged.

## Fails when

Fails on a managed file that is missing or drifted and has no complete, unexpired record. Fails when the registry cannot be loaded. Never warns.

## Passes when

Passes for a private package, which owns no files in a consumer.

## Exceptions

Record id `managed-file:<path>` with a `path` field and the version 2 fields. Or run `internal-package-contract sync` to see the difference, and `sync --apply --update` to restore the file.

## Runs where

Runs in the consumer `contract` job and in both git hooks. IPC's own self-contract leaves it out: this repository is the source of the files, not a consumer.

## Limits and examples

Example record:

```json
{
  "exceptions": [
    {
      "id": "managed-file:.github/workflows/scorecard.yml",
      "version": 2,
      "justification": "The Scorecard workflow runs weekly here, not daily: the package changes rarely.",
      "path": ".github/workflows/scorecard.yml",
      "ruleBroken": "A managed workflow keeps the standard's trigger.",
      "attempted": "The standard's daily schedule; it exhausted the API quota shared with the benchmarks.",
      "constraint": "One quota serves every workflow of the repository.",
      "whyPreferable": "A weekly score stays current for a package released a few times a year.",
      "residualRisk": "A regression in the score is seen up to a week later.",
      "revisitWhen": "The package starts releasing weekly, or the quota is raised.",
      "expires": ""
    }
  ]
}
```

## Run it alone

```sh
npx internal-package-contract --checks ManagedFiles
```

**Next:** [Customizing](../customizing.md).
