---
"@maverickcer/internal-package-contract": patch
---

`internal-package-contract init --help` no longer lists `--force`, and the README, the adoption guide and the quick
start no longer say `--force` overwrites files. `init` never accepted the flag: it stopped with "unknown argument:
--force". `init` overwrites nothing but a shared document, and that only with `--docs`. A test runs `init` with every
option its help lists and fails on any it rejects.
