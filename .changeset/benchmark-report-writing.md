---
"@maverickcer/internal-package-contract": minor
---

BENCHMARKS.md follows the family's writing rules. The generator's own sentences are at most 25 words. A "Varying"
heading sits one level below its function or variant, so no heading level is skipped. `defineSuite` refuses any
sentence over 25 words in the text a suite supplies, naming the field and how the sentence starts. That text includes
`why`, `poorPerformanceMeans`, `complexityReason`, the descriptions and `notCovered` reasons. A package whose suite
has longer sentences gets that list from `npm run benchmark` and splits them.
