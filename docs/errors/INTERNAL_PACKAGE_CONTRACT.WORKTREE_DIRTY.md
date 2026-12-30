# INTERNAL_PACKAGE_CONTRACT.WORKTREE_DIRTY

Code: `INTERNAL_PACKAGE_CONTRACT.WORKTREE_DIRTY`

| Field      | Value                                                            |
| ---------- | ---------------------------------------------------------------- |
| Category   | conflict                                                         |
| Level      | info                                                             |
| Message    | The command would overwrite files that have uncommitted changes. |
| Message id | internal_package_contract.worktree_dirty                         |
| Retry      | false                                                            |

## What the reader can do

Commit or stash the files the message lists, then run the command again. (fix-input)

## What the developer does

Commit or stash the listed files. The command refuses to start over them so that its result is one diff you can review and undo with `git restore .`. Run `init`, `upgrade` and `add` on a clean tree, as the first step of the change.
