# Why one installed standard

For a maintainer who asks why the standard is installed and pinned instead of copied, and what it does not cover.

## Why one installed standard

Copying configs into every repository lets each copy drift on its own. A shared config package, such as an
ESLint config, covers one tool and stops before CI and release. A template generator writes the files once and
then forgets them.

This standard is installed, pinned and checked on every run. A fix made here reaches each package as one
re-pin pull request. A file the standard owns that drifts in a package fails `ManagedFiles` until
`sync --apply --update` restores it or an exception record says why it differs.

## What it is not

- **Not a menu.** The thresholds live in [`checks/`](../checks/) and apply to every package. A package can replace
  a check's policy (`checks/parts`), and nothing stops it, but the intended change is one made here for all.
- **Not for every package shape.** It expects TypeScript in `src/`, a build to `dist/` and Vitest tests. A
  package of another shape fails the checks that assume this one.
- **Not runtime code.** It is a development dependency. `PackedConsumer` fails an entry point that imports it
  at load time, because a clean install of the package does not have it.
- **Not a judge of meaning.** Checks compare structure, freshness and tool output. Whether prose is true or a
  design is sound stays a review decision. Nothing it produces claims compliance with any standard.

**Next:** [Quick start](quick-start.md).
