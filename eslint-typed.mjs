// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Type-aware lint rules for a package's own TypeScript, as one block a package adds after the baseline:
 *
 *   import baseline from "@maverickcer/internal-package-contract/eslint"
 *   import { createTypedConfig } from "@maverickcer/internal-package-contract/eslint-typed"
 *   export default [...baseline, ...createTypedConfig({ tsconfigRootDir: import.meta.dirname })]
 *
 * The rules need type information, which is why they are not in the baseline: the block turns on
 * `parserOptions.projectService`, so ESLint reads the package's own tsconfig for each file it lints. A file no
 * tsconfig includes fails lint with a message that names it; add it to a tsconfig, or to `ignores`.
 *
 * The rules catch a promise that is dropped or misused, the bug a function turning `async` leaves in every caller
 * that does not await it:
 * - `no-floating-promises`: a promise that is neither awaited, returned, nor handled;
 * - `no-misused-promises`: a promise where a boolean or a void callback is expected;
 * - `await-thenable`: an `await` on a value that is not a promise;
 * - `return-await`: a promise returned from inside `try` without `await`, so its failure skips the `catch`.
 *
 * And the plain mistakes only a type shows:
 * - `switch-exhaustiveness-check`: a `switch` over a union that misses a member and has no `default`;
 * - `require-array-sort-compare`: `sort()` on anything but strings, which orders 10 before 9;
 * - `no-for-in-array` and `no-array-delete`: an array walked by key, or left with a hole.
 *
 * Plain JavaScript, like `./eslint.config.mjs`, for the same reason: a consumer's config imports it from
 * `node_modules`, where Node does not strip TypeScript types.
 */
import path from "node:path"
import tseslint from "typescript-eslint"

/** The files the block covers when `files` is not given: a package's source, tests and examples. */
export const TYPED_FILES = Object.freeze([
  "src/**/*.{ts,tsx,mts,cts}",
  "test/**/*.{ts,tsx,mts,cts}",
  "examples/**/*.{ts,tsx,mts,cts}",
])

/** The rules the block turns on, each an error. */
export const TYPED_RULES = Object.freeze({
  "@typescript-eslint/no-floating-promises": "error",
  "@typescript-eslint/no-misused-promises": "error",
  "@typescript-eslint/await-thenable": "error",
  "@typescript-eslint/return-await": ["error", "error-handling-correctness-only"],
  "@typescript-eslint/switch-exhaustiveness-check": [
    "error",
    { considerDefaultExhaustiveForUnions: true },
  ],
  "@typescript-eslint/require-array-sort-compare": "error",
  "@typescript-eslint/no-for-in-array": "error",
  "@typescript-eslint/no-array-delete": "error",
})

/**
 * @param {{ tsconfigRootDir: string, files?: readonly string[], ignores?: readonly string[] }} options
 *   - `tsconfigRootDir`: the package root, as an absolute path (`import.meta.dirname` in `eslint.config.js`), where
 *     ESLint looks for the package's tsconfig. Required, because ESLint would otherwise look in this package's
 *     install folder.
 *   - `files`: the globs the block covers; {@link TYPED_FILES} by default.
 *   - `ignores`: globs inside `files` the block leaves out, such as folders the tsconfig excludes.
 * @returns {import("eslint").Linter.Config[]} one config block, to spread after the baseline.
 */
export function createTypedConfig(options) {
  const { tsconfigRootDir, files = TYPED_FILES, ignores = [] } = options ?? {}
  if (typeof tsconfigRootDir !== "string" || !path.isAbsolute(tsconfigRootDir)) {
    // The function's own name, so a rename that misses this line fails as soon as the message is built. Stable because
    // this package ships unminified, which the NoMinify check enforces.
    const name = createTypedConfig.name
    throw new TypeError(
      `${name}() needs tsconfigRootDir, the package root as an absolute path; it got ${JSON.stringify(tsconfigRootDir)}. Pass ${name}({ tsconfigRootDir: import.meta.dirname }) in eslint.config.js.`,
    )
  }
  return [
    {
      name: "internal-package-contract/typed",
      files: [...files],
      ignores: [...ignores],
      plugins: { "@typescript-eslint": tseslint.plugin },
      languageOptions: {
        parser: tseslint.parser,
        parserOptions: { projectService: true, tsconfigRootDir },
      },
      rules: { ...TYPED_RULES },
    },
  ]
}
