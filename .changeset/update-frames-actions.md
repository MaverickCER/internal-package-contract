---
"@maverickcer/internal-package-contract": minor
---

`UpdateFrames` also judges the GitHub Actions the workflows pin. It reads each `uses: owner/repo@<commit> # vX.Y.Z` line, asks GitHub (through `gh`) when that action's releases came out, and fails a pin that is 90 days behind a patch or minor, or 180 days behind a major. Decline a major by `owner/repo` in `.repo-contract/declined-updates.json`. An action with no release comment, or no releases, is named and not judged.
