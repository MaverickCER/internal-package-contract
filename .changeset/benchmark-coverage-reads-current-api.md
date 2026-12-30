---
"@maverickcer/internal-package-contract": patch
---

`BenchmarkCoverage` judges the API the branch ships. Each target is read from the `current.*` files `ApiContract`
writes, else from its `baseline.*`, so a benchmark for a function added on a branch counts on that branch.
`BenchmarkCoverage` runs after `ApiContract`. Nested targets such as `adapters/express/` are read too. Each function's
parameter types resolve in its own target, so two targets that each declare an `Options` stay apart.

`ApiContract` removes every target's `current.*` files before it extracts any, and again for a target whose
extraction fails. So no target is read from an old or partial API. Nothing to move.
