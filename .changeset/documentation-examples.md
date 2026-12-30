---
"@maverickcer/internal-package-contract": minor
---

`@maverickcer/internal-package-contract/documentation-examples` exports `listDocumentationExamples(cwd, pkg)`: every runnable
`@example` code block of a package's public exports. A package's own test compiles and runs each one, so an example
copied from a hover, the docs site or `documentation.json` is known to work. The runtime, globals and aliases an
example needs are the package's to supply.

`listDocumentationExamples` and the `DocComments` check read each target's `current.api.json`, which ApiContract rewrites
on every run, before its committed baseline. A fixed comment or example is seen without a baseline update.
`DocComments` runs after ApiContract. The shipped `documentation.json` is built from the baselines.

To use it: in a test, call `listDocumentationExamples(process.cwd(), pkg)` and compile and run each block it returns.
