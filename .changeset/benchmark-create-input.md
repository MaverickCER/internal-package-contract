---
"@maverickcer/internal-package-contract": minor
---

Breaking: in a benchmark suite, the `input` key of the `call` form is now `createInput`, and the `instruments` that
replace the clock and meters are `getNow`, `getCpuUsage`, `getHeapUsed` and `collectGarbage` (were `now`, `cpuUsage`,
`heapUsed` and `gc`). There is no alias: `defineSuite` refuses a suite that still gives `input`, with a message that
names `createInput`. MIGRATING.md lists each rename.
