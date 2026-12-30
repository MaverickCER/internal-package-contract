<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# UpdateFrames

For a maintainer whose `contract` run reports `UpdateFrames` and wants to know what it reads and why it fails.

No dependency the package ships is past the update time frames SECURITY.md states.

It is off until the package names it: `internal-package-contract add check UpdateFrames`.

## Reads

Package.json `dependencies`, their installed versions in package-lock.json, the release dates the npm registry gives, the Actions pinned in `.github/workflows` with the release dates GitHub gives (through `gh`), and `.repo-contract/declined-updates.json`, through `scripts/check-update-frames.mjs`. The rule is `scripts/update-frames.mjs`: a patch or minor of the installed major within 90 days of its release, a newer major within 180 days unless it is declined with a reason. An Action counts as a dependency named `owner/repo`; its release is the one in the comment after its commit pin (`# v4.1.0`).

## Fails when

Fails on each dependency past a frame, naming the release and what to run. A dependency installed from git, a file or another registry has no release dates on the npm registry; it is named in the result and not judged. Degrades as `UpdateFrames:lookup` when the registry cannot be asked, which fails a `--strict` run until a record accepts it.

## Passes when

None of the conditions above holds.

## Exceptions

None recorded in this standard.

## Runs where

[CI and the gates](../ci.md) lists where each gate runs.

## Limits and examples

Optional: a package turns it on by name. IPC's own self-contract runs it.

## Run it alone

```sh
npx internal-package-contract --checks UpdateFrames
```

**Next:** [Customizing](../customizing.md).
