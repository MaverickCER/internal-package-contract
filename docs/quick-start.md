# Quick start

For a maintainer who wants a package under the standard, running, in about five minutes.

## 1. Install

In a package whose git tree is clean:

```sh
npx @maverickcer/internal-package-contract init
```

To install from GitHub instead of npm, run it from the tag and pin the tag:

```sh
npx github:MaverickCER/internal-package-contract#v<version> init --spec github:MaverickCER/internal-package-contract#v<version>
```

In an empty directory, name the package instead:

```sh
npx @maverickcer/internal-package-contract init --name @scope/pkg --owner MyOrg
```

`init` pins the standard, adds what its checks need and ends with `doctor`. It overwrites nothing but a
shared document, and that only with `--docs`. `--dry-run` prints the plan and changes nothing.

## 2. Run every check

```sh
npm run contract
```

The run prints one line per check and a total. An existing package starts in adoption mode: every check
reports, and only the checks you promote fail the run.

## 3. Fix the first failure

Each failure names the command that fixes it. For a stale generated region it is
`npx internal-package-contract generate`. [Checks](checks.md) has one page for every check, with what it
reads and when it fails.

## 4. Do the steps only a person can take

`doctor` lists three: npm's trusted publisher, the repository's settings and secrets, and the review apps. Each
comes with the values to enter.

## 5. Keep it current

```sh
npx internal-package-contract upgrade vX.Y.Z
```

The scaffolded `sync-internal-package-contract.yml` opens a pull request for each new release.

**Next:** [What a package gets](../README.md#what-a-package-gets).
