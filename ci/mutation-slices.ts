// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * How many jobs the `mutation` job of `ci.yml` runs as. A full run is over 40,000 mutants, one at a time, and GitHub
 * ends a job after 6 hours, so one job cannot finish it. `mutation-plan` runs this file and hands its answer to
 * `mutation`, whose jobs each set `IPC_MUTATION_SHARD` to one selector. `scripts/mutation/shard.mjs` cuts the slices.
 *
 * A change that affects few files gets few slices, because a slice with no file is refused. A change that affects
 * none gets one, and that job says there is nothing to mutate.
 *
 * It is repository tooling, not shipped: CI runs `node ci/mutation-slices.ts --scope auto`.
 */
import { appendFileSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { resolveRunScope } from "../scripts/affected-scope.mjs"
import {
  expandMutate,
  getFileOfTarget,
  loadStrykerConfig,
  mutateGlobsOf,
} from "../scripts/mutation/shard.mjs"

/** The most slices a run is cut into: GitHub's free plan runs 20 jobs at once, and the other gates need some. */
export const MAX_SLICES = 14

/** The source text one slice is meant to mutate, in bytes. */
export const BYTES_PER_SLICE = 100_000

/**
 * @param sizes - the size in bytes of every target the run mutates.
 * @returns the selectors, such as `["1/2", "2/2"]`. Never empty, and never more than there are targets.
 */
export function listSlices(sizes: readonly number[]): string[] {
  const bytes = sizes.reduce((sum, size) => sum + size, 0)
  const wanted = Math.ceil(bytes / BYTES_PER_SLICE)
  const total = Math.max(1, Math.min(wanted, sizes.length, MAX_SLICES))
  return Array.from({ length: total }, (_, index) => `${String(index + 1)}/${String(total)}`)
}

const entry = process.argv[1]
if (entry !== undefined && path.resolve(entry) === fileURLToPath(import.meta.url)) {
  const cwd = process.cwd()
  const scope = (await resolveRunScope({
    argv: process.argv.slice(2),
    env: process.env,
    cwd,
  })) as { scope: string; mutate?: string[] }
  const targets =
    scope.scope === "affected"
      ? (scope.mutate ?? [])
      : expandMutate(
          cwd,
          mutateGlobsOf(await loadStrykerConfig(cwd, ["stryker.config.mjs"], undefined)),
        )
  const slices = listSlices(
    targets.map((target) => statSync(path.join(cwd, getFileOfTarget(target))).size),
  )
  console.log(`mutation: ${String(targets.length)} files in ${String(slices.length)} slice(s).`)
  const output = process.env["GITHUB_OUTPUT"]
  if (output !== undefined) appendFileSync(output, `slices=${JSON.stringify(slices)}\n`)
}
