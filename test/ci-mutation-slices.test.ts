import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { BYTES_PER_SLICE, listSlices, MAX_SLICES } from "../ci/mutation-slices.js"
import { getShardMutation } from "../scripts/mutation/shard.mjs"

const ROOT = path.resolve(import.meta.dirname, "..")

describe("listSlices", () => {
  it("gives one slice when there is nothing to mutate, or little", () => {
    expect(listSlices([])).toEqual(["1/1"])
    expect(listSlices([0])).toEqual(["1/1"])
    expect(listSlices([BYTES_PER_SLICE])).toEqual(["1/1"])
  })

  it("adds a slice when the text is one byte over what a slice takes", () => {
    expect(listSlices([BYTES_PER_SLICE, 1])).toEqual(["1/2", "2/2"])
  })

  it("never asks for more slices than files, because an empty slice is refused", () => {
    expect(listSlices([BYTES_PER_SLICE * 9])).toEqual(["1/1"])
    const sizes = [BYTES_PER_SLICE * 9, 1, 1]
    expect(listSlices(sizes)).toEqual(["1/3", "2/3", "3/3"])
    const files = sizes.map((_, index) => `src/${String(index)}.ts`)
    for (const spec of listSlices(sizes))
      expect(getShardMutation({ spec, files, sizeOf: () => 1 }).args[1]).toMatch(/^src/)
  })

  it("stops at the most jobs a run may take", () => {
    const slices = listSlices(Array.from({ length: 400 }, () => BYTES_PER_SLICE))
    expect(slices).toHaveLength(MAX_SLICES)
    expect(slices.at(-1)).toBe(`${String(MAX_SLICES)}/${String(MAX_SLICES)}`)
  })
})

describe("node ci/mutation-slices.ts", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-slices-"))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it("writes the slices of a full run as the JSON the matrix reads", () => {
    const output = path.join(dir, "output")
    const run = spawnSync(process.execPath, ["ci/mutation-slices.ts", "--scope", "full"], {
      cwd: ROOT,
      env: { ...process.env, GITHUB_OUTPUT: output },
      encoding: "utf8",
    })
    expect(run.stderr).toBe("")
    expect(run.status).toBe(0)
    const [, json] = /^slices=(.*)\n$/.exec(readFileSync(output, "utf8")) ?? []
    const slices = JSON.parse(json ?? "") as string[]
    expect(slices.length).toBeGreaterThan(1)
    expect(slices[0]).toBe(`1/${String(slices.length)}`)
  })
})
