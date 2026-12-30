---
"@maverickcer/internal-package-contract": minor
---

The benchmark kit's sentence rule is public: `getLongSentence(text)` and `MAX_SENTENCE_WORDS` from
`@maverickcer/internal-package-contract/benchmark`. A package that tests its own suite text uses the rule `defineSuite`
applies, instead of a copy that can drift.
