---
"@maverickcer/internal-package-contract": minor
---

A contract run refuses, before any check runs, flags that contradict each other: `--strict` with `--no-strict`,
`--checks` with `--only`, a `--checks` that names no check, and a `--skip` or `--changed` that leaves no check to
run. It also refuses a key it does not read in the `"internal-package-contract"` block of `package.json`, naming the
keys it does read. `site` and `LandingPage` refuse a top-level key in `docs/site.json` the site does not read.

`init` and `upgrade` refuse to start when `git status` fails in the folder, since they cannot tell what they would
overwrite. A step that stops at its time limit or cannot start says so, with the limit, in place of "failed".

To move: if a run stops with one of these messages, drop the flag it names, or fix or remove the key it names.
