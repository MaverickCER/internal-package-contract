---
"@maverickcer/internal-package-contract": minor
---

New blocking rules. Each failure names what to change.

- `Prose` also fails on `no longer`, `now`, `still` and `before this` in Markdown documents, and on `certified`,
  `compliant`, `guarantees` and `verified by a third party` in any prose outside a negation or quotes. To move: write
  what is true of the package; write what it checks or follows instead of a claim of standing.
- `TypeDocConfig` fails when `GUIDE.md`, `SECURITY.md`, `PRIVACY.md`, `docs/*.md` or `docs/migrations/*.md` exists and no
  effective `projectDocuments` glob covers it, and when a project document links by a relative path to a file that is
  not one. To move: add `"projectDocuments": ["{GUIDE,SECURITY,PRIVACY}.md", "docs/{*,migrations/*}.md"]` to
  `typedoc.json` (the scaffolded file has it). A project document is published at
  `<site>/api/documents/<file name without extension>.html`.
- `DocComments` also fails on a `@see` that names a repository-relative path, on a constant or class with no fenced
  `@example`, on an interface member with no summary, on an optional property of an options type with no
  `@defaultValue` (now also `*Settings`, `*Init`, `*Params` and a parameter named like an option bag), and, once
  `docs/` is built, on an `https` `@see` or `resources` link under the site URL that names no generated page.
- `ReadmeStructure` and `LandingPage` fail on a first sentence over 25 words in the npm `description`, the README
  bold lead, the site `description` and `hero.heading`.
- ESLint baseline: `ipc/no-weak-hash` fails on `createHash` or `createHmac` with MD5 or SHA-1 and on `subtle.digest`
  with SHA-1, in every file.
- `createStandardChecks(env)`, `createMutationCheck(env)` and `createSecuritySocketCheck(env)` take the environment as a parameter, and the checks
  read no `process.env` themselves; `contract.ts`, the config the bin runs, passes it. The parameter is required, so
  a call without it is a type error rather than a run that silently loses its CI settings. To move: call
  `createStandardChecks(process.env)`.
- The reusable release workflow refuses to publish 1.0.0 or later unless the caller passes
  `owner-approves-major-1: true`. The step that verifies what npm serves is named `Verify what npm serves`.
