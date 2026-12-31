---
"@maverickcer/internal-package-contract": patch
---

The Prose check reads Markdown fences as CommonMark does: a fence closes only on a line holding a run of the
opener's character, at least as long, and nothing else. A three-backtick block shown inside a four-backtick one
stays code, so its lines are not read as prose.
