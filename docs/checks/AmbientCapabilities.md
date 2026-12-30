<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# AmbientCapabilities

For a maintainer whose `contract` run reports `AmbientCapabilities` and wants to know what it reads and why it fails.

The package that would be published reaches no filesystem, process or environment its caller did not hand it.

It is off until the package names it: `internal-package-contract add check AmbientCapabilities`.

## Reads

The tarball `npm pack` would publish, unpacked and scanned by `scripts/check-ambient-capabilities.mjs` and `scripts/ambient/scan.mjs`. The rules come from package.json's `"internal-package-contract"."ambientCapabilities"`: what must not be reached, and which entry points may. The tarball is what a consumer receives, and what a bundler may have pulled more code into.

## Fails when

Fails on a shipped file that reaches a forbidden capability, also when the name is built from literal pieces (concatenation, template parts, `String.fromCharCode`, a bracket access or computed property with a literal key). Fails on a forbidden dependency in package.json. Fails on an invalid `ambientCapabilities` setting, and when the tarball cannot be packed or unpacked. Never warns.

## Passes when

Passes for a private package, which publishes nothing.

## Exceptions

None in a registry. An entry point that must reach a capability (a `bin`, an export such as `./node`) is listed under `"ambientCapabilities"."<capability>"`. Text a child process runs (a `node -e` script handed to spawn, a CI runner template) is a governed span under `"ambientCapabilities"."governedText"`: a file, a line range or a marker comment pair, the capability, the target process and a reason. The result lists each span as "governed: child-process text" with its file, lines and reason; a span is never skipped silently and never counts as scanned clean. A span that matches no file or holds no read of its capability fails as stale, with the fix.

## Runs where

[CI and the gates](../ci.md) lists where each gate runs.

## Limits and examples

Not in the standard set: a package turns it on by name (`add check AmbientCapabilities`). It then waits on `Tests`, so the build it packs is done.

Limit: a textual scan. It catches a literal `require("child_process")` or `process.env`, and the same name joined from literals; a name that comes from a variable or a call is out of reach, and it cannot show that no indirect route exists.

## Run it alone

```sh
npx internal-package-contract --checks AmbientCapabilities
```

**Next:** [Customizing](../customizing.md).
