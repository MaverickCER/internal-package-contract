// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Baseline commitlint config: Conventional Commits, as the default the
 * `Commits` check uses when a consumer has no commitlint config of its own.
 * `@commitlint/config-conventional` ships with internal-package-contract.
 *
 * A consumer extends it:
 *
 *   import baseline from "@maverickcer/internal-package-contract/config/commitlint"
 *   export default { ...baseline, rules: { ...baseline.rules, "scope-enum": [2, "always", ["core", "cli"]] } }
 *
 * @remarks
 * Rules, beyond those of `@commitlint/config-conventional`:
 *
 * - `no-co-author-trailer` (error): fails a commit whose raw message has a line that starts with
 *   `Co-Authored-By:`, matched case-insensitively, with optional spaces or tabs before the colon. The rule
 *   comes from an inline plugin in this file, so it is available to a consumer that spreads `plugins` as
 *   well as `rules`.
 * - `body-max-line-length` and `footer-max-line-length` (warning): 100 characters.
 *
 * A consumer that spreads only `rules` and drops `plugins` loses the plugin, and commitlint then reports
 * the rule as unknown. The module only exports an object: importing it reads and writes nothing.
 * @example
 * ```js
 * // commitlint.config.mjs
 * import baseline from "@maverickcer/internal-package-contract/config/commitlint"
 *
 * export default {
 *   ...baseline,
 *   rules: { ...baseline.rules, "scope-enum": [2, "always", ["core", "cli"]] },
 * }
 * ```
 * @see `checks/commits.ts`, the `Commits` check that uses this file as its fallback.
 * @type {import('@commitlint/types').UserConfig}
 */
export default {
  extends: ["@commitlint/config-conventional"],
  plugins: [
    {
      rules: {
        // A `Co-Authored-By:` line makes GitHub list that identity as a contributor of the
        // repository. Credit is the maintainer's to give, so no commit here carries one.
        "no-co-author-trailer": ({ raw }) => [
          !/^co-authored-by[ \t]*:/im.test(raw ?? ""),
          "commits must not carry a Co-Authored-By trailer; remove the line from the message",
        ],
      },
    },
  ],
  rules: {
    "no-co-author-trailer": [2, "always"],
    "body-max-line-length": [1, "always", 100],
    "footer-max-line-length": [1, "always", 100],
  },
}
