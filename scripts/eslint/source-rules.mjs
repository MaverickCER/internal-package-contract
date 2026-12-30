// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The rules a library's own source must pass, and the ESLint config the `SourceRules` check runs them with. The baseline
// (`eslint.config.mjs`) and `eslint-typed.mjs` turn the same rules on for `Lint` and the editor; a package can leave
// either out of its own config without an error, so `SourceRules` runs them again from here.
import eslintComments from "@eslint-community/eslint-plugin-eslint-comments"
import tseslint from "typescript-eslint"
import { TYPED_RULES } from "../../eslint-typed.mjs"
import { NO_DOCUMENTATION_IMPORT } from "./no-documentation-import.mjs"
import { LOGIC_RULES } from "./logic-rules.mjs"
import { NO_NETWORK } from "./no-network.mjs"
import { NO_WEAK_HASH } from "./no-weak-hash.mjs"

/** The standard's own rules, under one plugin name: flat config refuses two different plugins of the same name. */
export const IPC_PLUGIN = {
  rules: {
    "no-network": NO_NETWORK,
    "no-documentation-import": NO_DOCUMENTATION_IMPORT,
    "no-weak-hash": NO_WEAK_HASH,
  },
}

/** The comments that may change what ESLint does in a file. One that sets a rule (`eslint <rule>: off`) may not. */
export const COMMENT_RULE = Object.freeze([
  "error",
  {
    allow: [
      "eslint-disable",
      "eslint-disable-line",
      "eslint-disable-next-line",
      "eslint-enable",
      "exported",
      "global",
      "globals",
    ],
  },
])

const SOURCE = ["src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"]
const TYPED = ["src/**/*.{ts,tsx,mts,cts}"]
/** What sits in `src/` and is not the library: declarations, tests, stories and fixtures. */
export const NOT_SOURCE = Object.freeze([
  "**/*.d.{ts,mts,cts}",
  "**/*.{test,spec,stories}.*",
  "**/{__tests__,__fixtures__,fixtures,node_modules}/**",
])

/**
 * @param {string} root - the package root, as an absolute path.
 * @param {boolean} isTyped - whether the package has a tsconfig, which the rules that read types need.
 * @returns {import("eslint").Linter.Config[]} the config `SourceRules` runs.
 */
export function createSourceConfig(root, isTyped) {
  return [
    { ignores: [...NOT_SOURCE] },
    {
      files: SOURCE,
      plugins: { ipc: IPC_PLUGIN, "eslint-comments": eslintComments },
      languageOptions: { parser: tseslint.parser },
      linterOptions: { reportUnusedDisableDirectives: "off" },
      rules: {
        ...LOGIC_RULES,
        "ipc/no-network": "error",
        "ipc/no-documentation-import": "error",
        "ipc/no-weak-hash": "error",
        "eslint-comments/no-use": COMMENT_RULE,
      },
    },
    {
      files: TYPED,
      plugins: { "@typescript-eslint": tseslint.plugin },
      ...(isTyped && {
        languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: root } },
        rules: { ...TYPED_RULES },
      }),
    },
  ]
}
