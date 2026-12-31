# INTERNAL_PACKAGE_CONTRACT.GIT_UNAVAILABLE

Code: `INTERNAL_PACKAGE_CONTRACT.GIT_UNAVAILABLE`

| Field      | Value                                     |
| ---------- | ----------------------------------------- |
| Category   | unavailable                               |
| Level      | info                                      |
| Message    | Git could not answer.                     |
| Message id | internal_package_contract.git_unavailable |
| Retry      | false                                     |

## What the reader can do

Check that git is installed and that this folder is a git work tree (`git status`), then run the command again. (fix-input)

## What the developer does

Install git, run the command inside a work tree (`git init` makes one), and make sure `git status` works there. A shallow clone is enough for most commands. Run the contract from the repository root in CI, after the checkout step.
