---
"@maverickcer/internal-package-contract": patch
---

Every job in the scaffolded workflows sets `timeout-minutes`, so a hung step cannot hold a runner for six hours.
The `contract` job gets 240 minutes.
