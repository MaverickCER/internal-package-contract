<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# DistNoUrls

For a maintainer whose `contract` run reports `DistNoUrls` and wants to know what it reads and why it fails.

Every URL in the build output is explained by a committed record.

## Reads

Every file under `dist/` (code, declarations, sourcemaps) through repo-contract's `distNoUrls` scanner, and `.repo-contract/exceptions/dist-urls.json`. Socket.dev flags each `scheme://` string in a published package as a "URL strings" alert, so none ships unexplained.

## Fails when

Fails on a distinct URL whose record is missing or incomplete. Fails on a record whose URL no longer ships (stale; delete it). Fails when `dist/` does not exist (build first), and when the registry cannot be loaded or written. Never warns.

## Passes when

None of the conditions above holds.

## Exceptions

Record id `dist-url:<url>` with a `url` field, the security fields and the version 2 fields. The security fields are `alternatives`, `remediation`, `method` and `exceptionType`, of any type. A blank stub is written for every new URL; the check fails until it is filled in. No URL is forbidden outright.

## Runs where

Runs in the consumer `contract` job and in both git hooks. It runs after `Build`. IPC's own self-contract leaves it out: this package has no `dist/`.

## Limits and examples

Example record:

```json
{
  "exceptions": [
    {
      "id": "dist-url:https://example.test/spec",
      "version": 2,
      "justification": "Part of a bundled dependency's error message; not authored here.",
      "alternatives": "Stop bundling that dependency.",
      "remediation": "Revisit when the dependency is replaced.",
      "method": "independent-human-review",
      "exceptionType": "accepted-risk",
      "url": "https://example.test/spec",
      "ruleBroken": "No URL ships in the build output.",
      "attempted": "Stripping the string at build time; the message then points nowhere.",
      "constraint": "The dependency's error message is its own text.",
      "whyPreferable": "A documented URL in an error beats a truncated one.",
      "residualRisk": "Socket.dev lists the URL on the package page.",
      "revisitWhen": "The dependency is replaced or stops embedding the URL.",
      "expires": ""
    }
  ]
}
```

## Run it alone

```sh
npx internal-package-contract --checks DistNoUrls
```

**Next:** [Customizing](../customizing.md).
