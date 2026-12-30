---
"@maverickcer/internal-package-contract": minor
---

Breaking: a new standard check, `SourceRules`, runs the rules for a library's source over `src/`, whatever the package's
own ESLint config says. A config that left out the `./eslint` baseline or the `./eslint-typed` block passed `Lint` with
nothing said. The rules: no network connection, no MD5 or SHA-1, no documentation import, no dropped or misused promise,
and no plain mistake such as a `switch` that misses a case. An `eslint-disable` comment with its reason excuses a finding.

The `./eslint` baseline adds ESLint's rules for plain mistakes in `src/`, covers `.tsx` and `.jsx` there, and refuses a
comment that sets a rule (`eslint <rule>: off`). `./eslint-typed` adds `return-await`, `switch-exhaustiveness-check`,
`require-array-sort-compare`, `no-for-in-array` and `no-array-delete`.
