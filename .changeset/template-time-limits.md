---
"@maverickcer/internal-package-contract": patch
---

Every job the scaffolded workflows run themselves sets `timeout-minutes`, so a hung step cannot hold a runner for six
hours. The `contract` job gets 240 minutes. The shared release and pin-sync workflows they call set none, since those
run a package's own `verify` script and wait for its checks.
