---
"@maverickcer/internal-package-contract": minor
---

Breaking: `EngineMatrix` reads the exact minimum from `engines.node` with semver, so `>=22.12.0` needs Node.js 22.12.0,
not any 22. A workflow tests the floor when a `node-version:` is exactly that version, or when it has the template's
`node-floor` job. A line such as `22.x`, which sets up the newest 22, no longer counts. A range with no lower bound
(`*`, `<24`) fails as unreadable.

The new `internal-package-contract node-floor --output <file>` command prepares that job. It reads the exact minimum,
packs the package into a fresh consumer under the OS temp folder, and refuses one with a `node_modules` in a folder
above it. It adds each `nodeFloor.consumerDependencies` entry at its package-lock.json version and writes `exports.mjs`.
That module loads every export but those `nodeFloor.skipExports` names, and fails when a dual entry's import and
require sides export different names. The command fails when `scripts/smoke-floor.mjs` is missing and prints the
smoke call. The template's `node-floor` job builds and packs on 24, then installs and runs on exactly the floor. New
packages get a starter `scripts/smoke-floor.mjs`.
