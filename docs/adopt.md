# Adopt it

For a maintainer bringing a new or existing package under the standard.

One command, in an existing package or in an empty directory:

```sh
# an existing package: bring it under the standard
npx @maverickcer/internal-package-contract init

# a new package, in an empty directory
npx @maverickcer/internal-package-contract init --name @scope/pkg --owner MyOrg
```

`init` ends with `doctor`, a read-only report of what is set up, what to run next, and the steps only a person
can take. Running `init` again is safe: a second run leaves the scaffold byte for byte unchanged
(`test/init-scaffold-health.test.ts`). `init` refuses to start over uncommitted changes and never overwrites a
file the package has, so `git restore .` and `git clean` (for the files it added) undo it. `--docs` is the one way to overwrite: it replaces a shared
document the package has with the standard's.

**In an existing package**, `init` adds:

- the pin and the `contract` script;
- the scripts and overrides the checks need;
- the hygiene files;
- the contract, release, Scorecard and pin-sync workflows;
- the git hooks and the Changesets config.

It writes every config, document and template the package lacks. It drafts `docs/surface.json`, starts
adoption mode and generates the API map.

**In an empty directory**, `--name` scaffolds a complete package from
[`template/package/`](../template/package). `init` then installs, scaffolds again with the pin the lockfile names,
and runs `doctor`.

`init` reads the lockfile to find the package manager. The template's workflows and pin reading are npm's, so `init`
refuses a package that uses another manager, names the reason and the next step, and writes nothing
(`scripts/init/package-manager.mjs`; `test/init-package-manager.test.ts`). `init` ends with at most three next
steps, each a command or a link.

Flags: `--dry-run` prints every file `init` would write and every setting it would change, and changes nothing;
with `--json` it prints the same as one JSON document. With `--github` it also reads the repository's rulesets
and prints the request it would send; nothing is sent (`test/github-ruleset.test.ts`). `--strict` skips adoption
mode. `--github` applies a branch ruleset through the `gh` CLI: deletion and force-push protection, a required pull
request with review threads resolved, and the `contract` and `required` checks, strict. Every run scaffolds
`CODEOWNERS`. `BranchProtection` reads the rules, the checks and that file back (`test/branch-protection.test.ts`).
Without `--github` no repository setting changes. `--docs` takes the standard's
version of a shared document the package already has. `--tag vX.Y.Z` or `--spec <dependency spec>` chooses what
to pin. `--owner` and `--description` fill in the repository and description.

**Adoption mode.** A package that adopts starts with every check reporting, but only promoted checks deciding
the exit code. `init` writes `.repo-contract/adoption.json` (ninety days, nothing promoted). A failing check is
a `FAIL`, shown as `FAIL (advisory)`, and the run exits 0. `promote <Check>` makes a check strict;
`promote --all` ends the mode. `AdoptionMode` warns with the days left and fails once the date has passed.
`--strict` is not suspended during adoption: an unrecorded "not evaluated" result of a promoted
check fails under CI (`test/adoption-mode.test.ts`).

Three steps cannot be scripted: npm's trusted publisher, the repository's settings and secrets, and the review
apps. `doctor` lists them with the values to enter.

**Working on the standard itself.** Install a local checkout as a copy:
`npm install --install-links --save-dev file:../internal-package-contract`. A plain `file:` dependency is a
symlink, which makes the standard resolve its tools from the wrong `node_modules`. `doctor` says so when it
finds one. Otherwise install a release from npm, `@maverickcer/internal-package-contract@^<version>`. A GitHub tag,
`github:MaverickCER/internal-package-contract#v<version>`, works the same; never pin `#main`.

## What installing it gives you

A consumer installs a release from npm, or from this repository by tag. Each workflow that calls one of its
reusable workflows is pinned to the commit of that release's tag: from the lockfile for a GitHub install, and from
`git ls-remote` of the tag for an npm install (`scripts/init-lib.mjs`, `test/npm-install-pins.test.ts`). For
`npm run contract`, it gets `repo-contract`,
every executor and every tool config transitively. `bin/contract.mjs` prepends every `node_modules/.bin` it
finds, including this package's nested one.

That transitivity stops at the consumer's own scripts and at TypeScript's type resolution. A consumer that runs
`build` or `test` outside the contract, or extends the bundled `tsconfig` baseline, needs its own `typescript`,
`@types/node`, `vitest` and `@vitest/coverage-v8` devDependencies. Every current consumer has them.

This package needs the Node.js range in its own `engines.node`; the [README](../README.md#requirements) lists it.

There is no programmatic import of this package: `contract.ts` ships as raw TypeScript, which Node refuses to
type-strip under `node_modules`. The CLI is the supported way to run it; `./eslint`, `./prettier`, `./tsconfig`
and `./config/*` are the tool configs.

**Git hooks** are installed by `init` or by `internal-package-contract install-hooks`, once per clone. The
scaffold has no install-time script (`test/init-scaffold-health.test.ts` checks the scaffold's `package.json`
for `preinstall`, `install`, `postinstall`, `prepare` and `prepublish`). `GitHooks` warns when they are missing.
It fails when `contract-queue.hooksPath` is set but names a folder that does not exist or is not the bundled
hooks, as an unscoped `node_modules/internal-package-contract/hooks` does under the scoped name. CI runs the same contract under `--scope auto`, so a skipped hook changes nothing about what a
pull request must pass. The full run is the push to `main`.

| Hook         | Runs                                                                                            |
| ------------ | ----------------------------------------------------------------------------------------------- |
| `pre-commit` | the contract under `--scope affected`: every check the change can reach, slow analyses included |
| `commit-msg` | commitlint, with the bundled config                                                             |
| `pre-push`   | everything except the slow analyses (`Coverage`, `Crap`, `Mutation`)                            |

**Next:** [What a package gets](../README.md#what-a-package-gets).
