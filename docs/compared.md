# Compared with other tools

For a developer deciding between this standard and the tools they use today.

Each row states one fact the tool's own page says about itself. It names the page, the date it was read and the
SHA-256 of the bytes read. Nothing here says a tool lacks a feature: a README that does not mention a thing says
nothing about the tool. The last column says what this standard does for the same job.

| Instead of                                 | What its own page says                                                                                                                          | Source           | What this standard does for the same job                                                                                          |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| A hand-kept template                       | No source: this row names a category, not a product.                                                                                            | none             | `init` adds the files and `upgrade vX.Y.Z` brings each one up to the pinned release, so a package does not copy fixes by hand.    |
| `tsdx`                                     | "Zero-config CLI for TypeScript package development"; it builds on bunchee, vitest, oxlint and oxfmt.                                           | [1](#sources)    | Runs the package's own `build` script as the `Build` check, and ships lint, format and test configs a package can use.            |
| `projen`                                   | It "synthesizes project configuration files" from a typed definition and is "not a one-off generator".                                          | [2](#sources)    | `upgrade` rewrites the files the standard owns, and `ManagedFiles` fails a pull request when one drifts from the pinned release.  |
| `changesets` + a CI file                   | "A tool to manage versioning and changelogs with a focus on monorepos"; its README says the workflow also benefits single-package repositories. | [3](#sources)    | Uses Changesets. `ApiContract` and `SurfaceContract` fail a pull request whose changesets declare a smaller bump than the change. |
| The `typescript-eslint` repository's setup | Its README calls the repository a "Monorepo for typescript-eslint"; its CONTRIBUTING file sends the reader to a website.                        | [4, 5](#sources) | The standard is a package a repository pins, not a repository to copy from. This page does not judge that repository's setup.     |

## Sources

<details>
<summary>URL, date read and SHA-256 of each page</summary>

Each page was fetched raw with `curl` and the quoted words were found in the bytes. The README of a project changes,
so the hash names the version read.

| #   | URL                                                                                          | Read       | SHA-256                                                          |
| --- | -------------------------------------------------------------------------------------------- | ---------- | ---------------------------------------------------------------- |
| 1   | <https://raw.githubusercontent.com/jaredpalmer/tsdx/master/README.md>                        | 2026-12-23 | dfca2497d68f32cb1f9e42150eec23228b2711bc3f199474e483f5ade5159df4 |
| 2   | <https://raw.githubusercontent.com/projen/projen/main/README.md>                             | 2026-12-23 | f06856a68888fdc3793df9ff01115a82691afe78610ac1b8434faca80b39c3e7 |
| 3   | <https://raw.githubusercontent.com/changesets/changesets/main/README.md>                     | 2026-12-23 | e329435714879ba189de905281aa828a33e4933c1d378aad8cfb153359919880 |
| 4   | <https://raw.githubusercontent.com/typescript-eslint/typescript-eslint/main/README.md>       | 2026-12-23 | a2b469bb3c06d8b19ad8e428f55abeb470b748e6a24a8a1ecf812f5ef34ffbfa |
| 5   | <https://raw.githubusercontent.com/typescript-eslint/typescript-eslint/main/CONTRIBUTING.md> | 2026-12-23 | 5a52eaf8c5323faeb3bbd5dc664202c7fbc605e44011276cc1ddd0521af50c98 |

</details>

**Next:** [Adopt it](adopt.md).
