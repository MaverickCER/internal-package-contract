---
"@maverickcer/internal-package-contract": patch
---

`SecuritySecrets`: a package with its own `.secretlintrc.json` keeps what the bundled rules allow, so the sample key AWS
publishes no longer turns into a finding when the package adds a rule of its own.
