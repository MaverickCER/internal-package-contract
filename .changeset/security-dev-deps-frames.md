---
"@maverickcer/internal-package-contract": minor
---

`SecurityDevDeps` never warns. A critical development-only advisory fails at once. Every other one passes while it
is inside the remediation time frame SECURITY.md gives its severity (high 14 days, moderate 30, low and info 90),
counted from the day the check first saw an advisory on that package, and fails after. A wider range or a changed
severity on the same package keeps that day. Each is listed with its due day. The check keeps those days in
`.repo-contract/dev-advisories.json`, adding a new package with today and dropping a resolved one. It refuses a day
in that file that is not a real date or is after today, saying how to fix it.

To move: commit `.repo-contract/dev-advisories.json` when a run writes it, so CI counts from the same day.
