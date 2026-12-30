<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->

# GithubActions

For a maintainer whose `contract` run reports `GithubActions` and wants to know what it reads and why it fails.

Every workflow under `.github/workflows/` passes actionlint.

## Reads

The workflow files, through actionlint 1.7.12 (`scripts/actionlint/run.mjs`). The binary is fetched from the official GitHub release once, its archive checked against the release's checksums file before it is unpacked, and the binary checked again before every run (`scripts/actionlint/assets.mjs`). A mismatch stops the check and nothing is run. It is cached under `node_modules/.cache/internal-package-contract/actionlint`, or the folder `IPC_ACTIONLINT_CACHE` names. `ACTIONLINT_BIN` runs a binary of your own instead.

## Fails when

Fails on any finding, and when the verified binary or shellcheck cannot be had, naming why. Fails when actionlint cannot resolve a project root because this is not a git repository yet; the fix is `git init`, as `GitHygiene` says. Never warns.

## Passes when

Passes with no `.github/workflows/` directory. Passes on a clean exit with no JSON: some actionlint versions print nothing.

## Exceptions

None.

## Runs where

Runs in the consumer `contract` job, in both git hooks, and in IPC's own self-contract.

## Limits and examples

Environment: the script gets only what this check hands on from the env the consumer passes: `PATH` and the system folders a process needs, `ACTIONLINT_BIN`, `IPC_ACTIONLINT_CACHE`, `SHELLCHECK_OPTS`, `XDG_CONFIG_HOME`, and `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY`, which Node's fetch honors through `NODE_USE_ENV_PROXY`. No token is handed on.

Shell lint: actionlint checks the shell in `run:` steps with shellcheck, and skips that without a word when it finds none. So the run script finds shellcheck on `PATH` (or at the path package.json's `"internal-package-contract"."githubActions"."shellcheck"` names) and hands actionlint its path; with none, the check fails and names an install command per OS. The opt-out, `"shellcheck": "skip"`, runs without shell lint, prints so, and the result says "shell lint skipped by opt-out". The template never sets it. `SHELLCHECK_OPTS` and `XDG_CONFIG_HOME` are handed on for shellcheck's own settings.

## Run it alone

```sh
npx internal-package-contract --checks GithubActions
```

**Next:** [Customizing](../customizing.md).
