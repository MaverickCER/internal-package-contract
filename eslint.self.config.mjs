/**
 * This repository's own ESLint configuration: the baseline consumers extend (`./eslint.config.mjs`), plus the
 * type-aware promise rules (`./eslint-typed.mjs`) over this repository's TypeScript. The baseline stays untyped, so
 * a consumer that extends it needs no tsconfig wiring; the typed block is the same one a package adds itself.
 *
 * `npm run lint` and the contract's `Lint` check pass this file with `-c`. An editor that reads
 * `eslint.config.mjs` shows the baseline alone.
 */
import baseline from "./eslint.config.mjs"
import { createTypedConfig } from "./eslint-typed.mjs"

export default [
  ...baseline,
  ...createTypedConfig({
    tsconfigRootDir: import.meta.dirname,
    files: [
      "*.ts",
      "checks/**/*.ts",
      "ci/**/*.ts",
      "runtime/**/*.ts",
      "scripts/**/*.ts",
      "test/**/*.ts",
    ],
    // A fixture is input to a test, linted by the test that owns it; a template is linted where it is scaffolded.
    ignores: ["test/fixtures/**", "template/**"],
  }),
]
