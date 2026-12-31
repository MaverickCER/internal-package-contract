# Mutation testing

For a maintainer who runs, shards or speeds up the Mutation check.

The check always runs every mutant, whatever a package's `incremental` setting says. A result carried over from
other conditions can pass a gate a cold run would fail, as one did here (`test/mutation.test.ts`). A run over
inputs that have not changed is not run twice. A clean run is kept under a hash of every file git does not
ignore and of the Node.js version. When a later run has the same hash, the kept evidence is put back and judged
as a fresh one. The memo never applies under CI, and `IPC_MUTATION_MEMO=0` runs regardless. Only a run in which
every mutant was caught or left out is kept (`test/mutation-memo.test.ts`). While writing,
`internal-package-contract mutation` mutation-tests only what a change touched; only the full check can say a
change is finished.

A mutant that times out is run again alone before the timeout counts; at most five are. One caught the second
time is recorded as caught. One that times out again stays a failure (`test/mutation-confirm-timeouts.test.ts`).

When the run does not fit in one job, split it. `IPC_MUTATION_SHARD=i/n` mutates slice `i` of `n`, cut
heaviest-first by size, the same way every time. A record in `mutation.json` for a mutant in another slice is not
called stale. Merge with `node node_modules/@maverickcer/internal-package-contract/scripts/run-merge-mutation-reports.mjs
--total <n> --out reports/mutation/mutation.json 1=<report> 2=<report> ...`; it writes nothing and fails when a
slice is missing, repeated, unreadable, or overlaps another (`test/mutation-merge.test.ts`). Then a full run with
`IPC_MUTATION_REPORT=<merged report>` judges that report instead of mutating. It adopts a report only when:

- every mutant has a status;
- the file set matches a full run of this checkout;
- each file's text matches disk (`test/mutation-adopt.test.ts`).

Whatever it refuses, the previous evidence is removed first. A file the plan has and the report lacks is accepted
exactly when Stryker's instrumenter finds no mutant in it. data-cap is the only consumer that shards; no
template workflow does.

**Next:** [Release](release.md).
