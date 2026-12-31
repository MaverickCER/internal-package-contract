---
"@maverickcer/internal-package-contract": minor
---

The baseline ESLint config has a rule of its own, `ipc/no-documentation-import`: library source (`src/`) imports no
package's documentation export (`<package>/documentation`, `<package>/documentation.json`, or a path ending in
`documentation.json`). So a production bundle never carries every export's docs. Tests, scripts and dev tooling may
read it, and a type-only import is allowed. A specifier with a `?query` or `#hash` (`?raw`, `?url`) and a template
literal with no substitution are judged like a plain string.

To move: import the documentation export from a test, a script or dev tooling, not from `src/`.
