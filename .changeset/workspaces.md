---
"@maverickcer/internal-package-contract": minor
---

Monorepo support. `--workspaces` runs the repository checks (`REPOSITORY_CHECKS`) once at the root and the contract in
every workspace package, each in its own folder, and writes one merged report, `reports/contract/workspaces.json`.
`--workspace <name>` runs one package, by name or folder. Workspaces are read from `package.json` `workspaces` (npm,
yarn, bun) or `pnpm-workspace.yaml`. With `--scope affected`, a changed file selects its package and the packages that
depend on it. `init` at a workspace root lists the packages and says to run it in each one; `init --root` brings the
root itself under the standard.

To use it, run `npx internal-package-contract --workspaces` at the root. A bare run is unchanged.
