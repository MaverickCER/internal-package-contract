// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// ESLint's own rules for code that runs and does the wrong thing, on top of the ones `@eslint/js` recommends. Each one
// reports a mistake, never a style.

/** The rules, each an error. */
export const LOGIC_RULES = Object.freeze({
  // A `map`, `filter` or `sort` callback with a path that returns nothing.
  "array-callback-return": "error",
  "default-case-last": "error",
  // `== null` is the one loose comparison that means what it says.
  eqeqeq: ["error", "always", { null: "ignore" }],
  "no-constructor-return": "error",
  "no-implied-eval": "error",
  "no-self-compare": "error",
  // "${name}" in ordinary quotes prints the placeholder.
  "no-template-curly-in-string": "error",
  // A loop whose condition nothing in the loop changes, and one that never reaches a second round.
  "no-unmodified-loop-condition": "error",
  "no-unreachable-loop": "error",
  "no-unsafe-optional-chaining": ["error", { disallowArithmeticOperators: true }],
})
