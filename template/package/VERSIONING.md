# Versioning

`{{name}}` follows [Semantic Versioning](https://semver.org). Versions are produced by
[Changesets](https://github.com/changesets/changesets). The release pull request sets the version. A version
edited by hand on another branch fails `ApiContract` and `SurfaceContract`, whose baselines record the released
one.

- **Patch**: bug fixes and internal changes that do not alter the public API.
- **Minor**: backwards-compatible additions. While the version is `0.x`, a breaking change is
  also released as a minor, and says so in its changeset.
- **Major**: breaking changes to the public API, once the package is `1.0.0` or later.

The public API is whatever `package.json`'s `exports` map names. Anything else is private and may
change in any release.

## What the version number covers

Two checks compare each branch with the last release and fail unless its changeset declares a
large enough bump:

- **TypeScript API**: every entry point in `exports` that exposes types (`ApiContract`).
- **Everything else a user can depend on** (`SurfaceContract`):
  - the `--help` text and exit code of each `bin`, and of each command its help lists;
  - every JSON file `exports` serves (schemas and shared configs);
  - the inputs, secrets and outputs of the root `action.yml` and of each reusable workflow;
  - the headings of generated documents, when `package.json` lists their renderers under
    `internal-package-contract.surfaceRenderers`.

  Removing or changing any of them is a breaking change. Adding an optional flag, property or input is a
  minor change from `1.0.0`. Rewording a description is a patch.

Neither check sees a change in behavior behind an unchanged signature or `--help` text. `BehaviorChanges` sees the part a
test expects. A branch that changes what an existing test expects needs a line in a changeset. The line is
`Behavior change: <what a user sees now>` with a breaking bump, or `Behavior unchanged: <why the tests changed>`. What no test covers is judged in
review.

## Deprecation

A member leaves the public API in two releases, never one.

1. **Deprecate.** Add a `@deprecated` tag to the export's doc comment. Say what replaces it. Add a changeset: `ApiContract`
   lists the tag in its diff as a compatible change, so a `patch` or `minor` is enough. Release it.
2. **Remove.** In a later release, delete the member. The removal is a breaking change, so its changeset is a `minor` while
   the version is `0.x` and a `major` from `1.0.0`. That puts it at the next minor release at the earliest.

`ApiContract` fails a branch that removes a member the last release did not mark `@deprecated`. A deprecated class
deprecates its own properties and methods. To turn the rule off for a package, set
`"internal-package-contract": { "apiContract": { "requireDeprecation": false } }` in `package.json`.

A command, flag, schema or workflow input should follow the same two steps, with the notice in its `--help` text or
description. `SurfaceContract` judges only the bump of its removal, so the first step is yours to keep.

<!-- ipc:prompt: list stable / experimental / private surfaces here when they diverge. -->
