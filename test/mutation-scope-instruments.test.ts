import path from "node:path"
import { expect, it } from "vitest"
import { getMutantFreeFiles } from "../scripts/mutation/mutant-free.mjs"
import { expandMutate, loadStrykerConfig, mutateGlobsOf } from "../scripts/mutation/shard.mjs"

const ROOT = path.resolve(import.meta.dirname, "..")

// Stryker instruments every file before it runs one mutant, so a single file it cannot place a mutant in ends the whole
// run. `typeof import("./x.js")` in code is one: Stryker mutates the text inside it, where only a literal is legal.
it("lets Stryker place its mutants in every file this repository mutates", async () => {
  const files = expandMutate(
    ROOT,
    mutateGlobsOf(await loadStrykerConfig(ROOT, ["stryker.config.mjs"], undefined)),
  )
  expect(files.length).toBeGreaterThan(200)
  const refused: string[] = []
  for (const file of files) {
    await getMutantFreeFiles(ROOT, [file]).catch((error: unknown) => {
      refused.push(`${file}: ${String(error).split("\n")[0] ?? ""}`)
    })
  }
  expect(refused).toEqual([])
}, 120_000)
