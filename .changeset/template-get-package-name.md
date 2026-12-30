---
"@maverickcer/internal-package-contract": minor
---

The package that `init` scaffolds names its placeholder export `getPackageName()`, not `packageName()`. It follows
the naming rules that the contract applies to the package, which start function names with a verb. A package that
was scaffolded earlier keeps its own source: nothing in it is managed.
