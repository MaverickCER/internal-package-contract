---
"@maverickcer/internal-package-contract": patch
---

The benchmark checks read the suite a new package is scaffolded with. `init` writes it at `benchmarks/suite.mjs`, but
`BenchmarkCoverage`, `BenchmarkComplexity` and the change report looked only in folders under `benchmarks/`, so they
passed without reading it, and a local `npm run benchmark` wrote its results to `.benchmark-local/benchmarks/` in
the folder above the package. They now read that suite, named `.` in their messages. A local run writes to
`.benchmark-local/` at the package root, and the template's `.gitignore` lists `.benchmark-local/`. In
`WRITING-BENCHMARKS.md`, the `npm run benchmark` line says where results go instead of naming `performance-*` folders.
`sync-benchmark-guides` updates a package's copy.
