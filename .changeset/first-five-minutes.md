---
"@maverickcer/internal-package-contract": minor
---

- Every error and problem message in `scripts/`, `checks/` and `bin/` ends with what to do next, and
  `test/error-messages-next-step.test.ts` fails on any message that does not.
- `internal-package-contract --explain <Check>` prints a check's doc comment: what it reads, when it fails, what an
  exception covers and where it runs. `--json` prints it as JSON. An unknown name exits 1 and lists the three
  closest names.
- A run lists each check it did not run, whether `--checks`, `--skip` or `--changed` left it out, with the reason and
  what runs it. The report holds the same list under `omitted`. The Socket scan, which waits for every other
  check, says what to fix before it runs.
- `init --dry-run` lists every file it would write and every setting it would change. `init --dry-run --json`
  prints the same as JSON. `init` ends with three next steps at most, each a command or a link.
- `init` reads the package manager from the lockfile and writes its scripts. It refuses pnpm, yarn and bun, and
  two lockfiles at once, with the reason and the next step, and writes nothing.
- A failure that comes from the environment (git, hooks, the Socket token, an old Node.js) names `doctor` as its
  first step. The executable names an old Node.js before anything else runs.
- Colour never carries a result alone: every result keeps its `PASS`, `FAIL` or `SKIPPED` label. `NO_COLOR` turns
  colour off and `FORCE_COLOR` turns it on.

Nothing to move.
