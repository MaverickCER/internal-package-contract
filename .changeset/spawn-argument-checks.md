---
"@maverickcer/internal-package-contract": patch
---

Raises dependency floors to fixed versions; a Windows command-injection path through spawned npm/npx is closed.

- `cross-spawn` is now `^7.1.1`, the first version past GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh and
  GHSA-w3gc-668g-rf8f. Consumers install without this package's lockfile, so the floor is in `package.json`.
- Values taken from the tree being checked are validated before they reach a command line, and a refusal says what to
  change: the `github:` repository `upgrade` installs from, the `origin` owner and repository `gh api` is given, a
  pin's `# vX` tag comment, `--base` refs (`mutation`, `report`, `--scope`), the file names `mutation` and the
  secret scan pass on (the scan falls back to its glob for an unusual name), the tarball name `npm pack` prints, the
  script name `run-generated.mjs` runs, and `run-attw.mjs --exclude` entries.
- A test compares the lowest version each production dependency range admits with a committed snapshot of
  high and critical advisories (`npm run advisories:refresh` rewrites it).
