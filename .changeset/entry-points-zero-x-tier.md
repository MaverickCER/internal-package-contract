---
"@maverickcer/internal-package-contract": patch
---

The generated `entry-points` table's tier column reads `Tier (0.x: a break ships as a minor, with a changeset)` while
the package's version is `0.x`, so "Stable" reads no stronger than VERSIONING.md. From `1.0.0` it reads `Tier`. To
move: a 0.x package's region is stale once, so run `internal-package-contract generate`.
