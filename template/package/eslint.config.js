import baseline from "@maverickcer/internal-package-contract/eslint"
import { createTypedConfig } from "@maverickcer/internal-package-contract/eslint-typed"
import eslintConfigPrettier from "eslint-config-prettier/flat"
import tseslint from "typescript-eslint"

// Extends internal-package-contract's org-wide baseline; layer stricter, package-specific blocks
// after it. Prettier goes last so formatting still wins.
export default tseslint.config(
  ...baseline,
  { languageOptions: { parserOptions: { tsconfigRootDir: import.meta.dirname } } },
  // Type-checked rules for src/, test/ and examples/: no-floating-promises, no-misused-promises and
  // await-thenable, each an error. They read this package's tsconfig through projectService. Deleting this
  // line loses them: an unawaited promise or an async callback where a void one is expected then lints clean.
  ...createTypedConfig({ tsconfigRootDir: import.meta.dirname }),
  { ignores: ["dist", "coverage", "node_modules", ".stryker-tmp*", "docs/api", "docs/api-report"] },
  eslintConfigPrettier,
)
