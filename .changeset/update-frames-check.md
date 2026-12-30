---
"@maverickcer/internal-package-contract": minor
---

A new optional check, `UpdateFrames`, fails when a dependency the package ships is behind an update for longer than
its time frame: 90 days for a patch or minor of the installed major, and 180 days for a new major unless it is
declined with a reason in `.repo-contract/declined-updates.json`. It asks the npm registry when each release came
out, and degrades as `UpdateFrames:lookup` when it cannot. An alias is looked up under the name it is published
as. A dependency installed from git, a file or another registry has no release dates there, so the result names it
and does not judge it. A package turns it on with
`internal-package-contract add check UpdateFrames`.

Nothing to move: it is off until a package names it.
