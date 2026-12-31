// What this repository's own gates cover, in one place (coverage, CRAP, duplication, mutation). CRAP scores
// only the `.ts` files here: crap4ts skips `.mjs` (checks/crap.ts).
//
// The gates apply to everything this package ships and runs (`checks/`, `scripts/` and `bin/`)
// not just `checks/`. The only things left out are process entry points: a few lines that read argv
// or the environment, call a function that IS covered, and print. Their tests spawn them as a child
// process, which V8 coverage cannot attribute, so the logic they would hold lives in importable
// modules and the shell is excluded here, by name, never by pattern-matching more than it must.
// Adding a file to this list is a decision that belongs in review.

/** Source trees every gate covers. */
export const SCOPE_DIRS = ["checks", "scripts", "bin", "runtime"]

/**
 * Files outside those trees that every gate covers too. `config/` holds the files a consumer's tools load: data,
 * baselines, and TypeDoc plugins that their own tests (test/typedoc-*.test.ts) run inside a real TypeDoc. The
 * options reader for TypeDoc's `extends` chain is named here: `scripts/check-typedoc-config.mjs` and
 * `config/typedoc-markdown.mjs` both use it, and it sits in `config/` because a config export may import only from
 * `config/` (test/config-isolation.test.ts).
 */
export const SCOPE_FILES = ["config/typedoc-chain.mjs"]

/** Process entry points excluded from the gates (see above). */
export const ENTRY_SHELLS = [
  "scripts/check-*.mjs",
  "scripts/audit-dev-deps.mjs",
  "scripts/audit-pins.mjs",
  "scripts/code-scanning-alerts.mjs",
  "scripts/git-hygiene.mjs",
  "scripts/run-*.mjs",
  "scripts/socket-package-score.mjs",
  "scripts/benchmark/run-suite.mjs",
  "bin/*.mjs",
]

/**
 * Not Node runtime code. Declaration files carry none. The shared site assets are browser files the generated
 * pages load: Node cannot run them, so coverage and CRAP would score them as untested whatever the tests say.
 * Their content is pinned by `test/site-assets.test.ts` and the pages they ship in are checked for accessibility
 * (pa11y, axe) in every package that publishes one.
 */
export const NON_RUNTIME = ["**/*.d.mts", "**/*.d.ts", "**/site/assets/**"]
