---
"@maverickcer/internal-package-contract": patch
---

SECURITY.md lists the advisories a consumer's `npm audit` shows through IPC's development tools, under
"Advisories in development tools". There are five, all moderate or low: glob, minimatch, qs, semver and katex. Each
row says what the tool does with the affected code, whether the flaw can be reached through IPC, and the release that
fixes it. None is in code IPC ships. npm applies `overrides` only in the root project, so IPC's own overrides do not
reach a consumer. To clear these advisories, add the overrides SECURITY.md lists, each scoped to the tool its copy
comes through.
