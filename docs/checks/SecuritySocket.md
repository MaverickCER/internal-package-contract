<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# SecuritySocket

For a maintainer whose `contract` run reports `SecuritySocket` and wants to know what it reads and why it fails.

Every alert on the package's own Socket.dev page is fixed or accepted by a committed record.

## Reads

Package.json, and the npm registry, to learn whether the current version is published. Then `socket package score` for that version, or the latest published one when Socket has no result yet, through `scripts/socket-package-score.mjs`. A fresh cached score for the same version is reused. Then `.repo-contract/exceptions/socket.json`. The score covers the package and its whole transitive closure, peers included. `socket ci` is not used: it reports only the org policy's error level.

## Fails when

Fails on a `critical` or `high` alert, which no record can accept. Fails on any other alert whose record is missing or incomplete. Fails on a record whose alert is gone (stale; delete it). Fails when the registry cannot be loaded or written. Fails when the scan could not run for a reason other than a missing key. Those reasons are: the CLI is not installed, the token was refused, the network is unreachable, Socket rate-limited the token. Never warns on a finding.

## Passes when

Passes for a private package, and for a package that is not published yet.

## Exceptions

Record id `socket:<package>@<version>:<alert type>`, with `package`, `packageVersion`, `type` and `severity` fields, the security fields and the version 2 fields. The version is `self` for the scored package itself, so a release does not orphan the record. `exceptionType` must be one of `validated-false-positive`, `tooling-limitation`, `accepted-risk` or `required-for-package-to-exist`. A blank stub is written for every new alert. One degradation, `SecuritySocket:no-key`: no API token here or in CI. It warns locally, with the steps to get a token (`checks/socket-guidance.ts`). Under `--strict`, the CI default, it fails unless `.repo-contract/exceptions/environment.json` holds a complete record. The record id is `environment:SecuritySocket:no-key`; `init` writes one with an expiry date.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.

## Limits and examples

Example record:

```json
{
  "exceptions": [
    {
      "id": "socket:data-cap@self:unpopularPackage",
      "version": 2,
      "justification": "A new package with few downloads yet; popularity is not something code can change.",
      "alternatives": "None; publishing is the way to gain adoption.",
      "remediation": "Resolves itself as the package is adopted.",
      "method": "independent-human-review",
      "exceptionType": "required-for-package-to-exist",
      "package": "data-cap",
      "packageVersion": "self",
      "type": "unpopularPackage",
      "severity": "middle",
      "ruleBroken": "Every Socket alert on the package is fixed or accepted.",
      "attempted": "Nothing; the alert measures downloads.",
      "constraint": "A package is new before it is popular.",
      "whyPreferable": "Recording the alert keeps the page honest while adoption grows.",
      "residualRisk": "None to users; the alert is informational.",
      "revisitWhen": "The alert disappears from the package page.",
      "expires": ""
    }
  ]
}
```

## Run it alone

```sh
npx internal-package-contract --checks SecuritySocket
```

**Next:** [Customizing](../customizing.md).
