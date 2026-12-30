---
"@maverickcer/internal-package-contract": minor
---

Breaking: `GitHooks` fails when `contract-queue.hooksPath` is set but names a folder that does not exist, or one that
is not the bundled hooks. Git's hooks hand each hook to that path, so such a path lets a commit through with no
contract run. The message names the setting, its value and the `git config` line that points it at the bundled hooks.
An unscoped `node_modules/internal-package-contract/hooks` is such a path under the scoped name. When the setting is
unset, `GitHooks` reads `core.hooksPath` and warns when the hooks are not installed, as before.
