import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  expandMutate,
  getFileOfTarget,
  getFilesOfTargets,
  loadStrykerConfig,
  mutateGlobsOf,
  getShardMutation,
  getShardSpecOf,
} from "../scripts/mutation/shard.mjs"

let root: string
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "ipc-shard-"))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

const put = (file: string, bytes: number): void => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  writeFileSync(path.join(root, file), "x".repeat(bytes))
}

describe("getShardSpecOf", () => {
  it("reads the selector from IPC_MUTATION_SHARD", () => {
    expect(getShardSpecOf({ IPC_MUTATION_SHARD: "2/5" })).toBe("2/5")
  })

  it("is undefined, not a string, when the variable is not set", () => {
    expect(getShardSpecOf({})).toBeUndefined()
  })

  it("treats an absent, empty or blank variable as no sharding", () => {
    expect(getShardSpecOf({})).toBeUndefined()
    expect(getShardSpecOf({ IPC_MUTATION_SHARD: "" })).toBeUndefined()
    expect(getShardSpecOf({ IPC_MUTATION_SHARD: "  " })).toBeUndefined()
  })

  it("trims the selector", () => {
    expect(getShardSpecOf({ IPC_MUTATION_SHARD: " 1/3 " })).toBe("1/3")
  })
})

describe("mutateGlobsOf", () => {
  it("takes the patterns of a Stryker config", () => {
    expect(mutateGlobsOf({ mutate: ["src/**/*.ts", "!src/x.ts"] })).toEqual([
      "src/**/*.ts",
      "!src/x.ts",
    ])
  })

  it("falls back to what Stryker mutates by default when the config names none", () => {
    expect(mutateGlobsOf({})).toEqual(mutateGlobsOf(undefined))
    expect(mutateGlobsOf({}).length).toBe(2)
  })

  describe("expanded in a package, the default", () => {
    it("takes source files in src and lib of every extension Stryker mutates, and no test file or notes", () => {
      for (const file of [
        "src/a.ts",
        "src/b.mjs",
        "src/x/c.tsx",
        "lib/d.js",
        "src/e.vue",
        "src/f.cjs",
        "src/g.mts",
        "src/h.cts",
        "src/i.jsx",
        "src/j.html",
        "src/k.svelte",
      ]) {
        put(file, 1)
      }
      for (const file of [
        "src/a.spec.ts",
        "src/b.test.js",
        "src/A.Spec.ts",
        "src/B.Test.ts",
        "src/__tests__/m.ts",
        "src/note.md",
        "test/t.ts",
        "other/o.ts",
      ]) {
        put(file, 1)
      }
      expect(expandMutate(root, mutateGlobsOf(undefined))).toEqual([
        "lib/d.js",
        "src/a.ts",
        "src/b.mjs",
        "src/e.vue",
        "src/f.cjs",
        "src/g.mts",
        "src/h.cts",
        "src/i.jsx",
        "src/j.html",
        "src/k.svelte",
        "src/x/c.tsx",
      ])
    })
  })
})

describe("expandMutate", () => {
  it("lists the files the patterns match, sorted, relative to the package", () => {
    put("src/b.ts", 1)
    put("src/a.ts", 1)
    put("src/deep/c.ts", 1)
    put("test/t.ts", 1)
    expect(expandMutate(root, ["src/**/*.ts"])).toEqual(["src/a.ts", "src/b.ts", "src/deep/c.ts"])
  })

  it("removes what a later negated pattern matches, and only what it matches", () => {
    put("src/a.ts", 1)
    put("src/_ipc/m.ts", 1)
    put("src/b.test.ts", 1)
    expect(expandMutate(root, ["src/**/*.ts", "!src/_ipc/**", "!**/*.test.ts"])).toEqual([
      "src/a.ts",
    ])
  })

  it("lets a pattern after a negation add a file back", () => {
    put("src/a.ts", 1)
    put("src/b.ts", 1)
    expect(expandMutate(root, ["src/**/*.ts", "!src/**", "src/a.ts"])).toEqual(["src/a.ts"])
  })

  it("sorts the files whatever order the patterns added them in", () => {
    put("src/a.ts", 1)
    put("src/b.ts", 1)
    expect(expandMutate(root, ["src/b.ts", "src/a.ts"])).toEqual(["src/a.ts", "src/b.ts"])
  })

  it("lists a file once however many patterns match it", () => {
    put("src/a.ts", 1)
    expect(expandMutate(root, ["src/**/*.ts", "src/a.ts"])).toEqual(["src/a.ts"])
  })

  it("lists nothing when nothing matches", () => {
    expect(expandMutate(root, ["src/**/*.ts"])).toEqual([])
  })

  it("keeps a line range with its file, and lists a file with several ranges once", () => {
    put("src/a.ts", 1)
    put("src/b.ts", 1)
    expect(expandMutate(root, ["src/a.ts:1-10", "src/a.ts:20-30", "src/b.ts:2:5-4:9"])).toEqual([
      "src/a.ts:1-10,src/a.ts:20-30",
      "src/b.ts:2:5-4:9",
    ])
  })

  it("mutates the whole of a file that one pattern names with a range and another without", () => {
    put("src/a.ts", 1)
    expect(expandMutate(root, ["src/a.ts:1-10", "src/a.ts"])).toEqual(["src/a.ts"])
    expect(expandMutate(root, ["src/a.ts", "src/a.ts:1-10"])).toEqual(["src/a.ts"])
  })

  it("takes a ranged pattern's file from a glob, and lets a negation remove it", () => {
    put("src/a.ts", 1)
    put("src/b.ts", 1)
    expect(expandMutate(root, ["src/*.ts:1-5", "!src/b.ts"])).toEqual(["src/a.ts:1-5"])
  })

  it("does not list directories", () => {
    mkdirSync(path.join(root, "src", "dir.ts"), { recursive: true })
    put("src/a.ts", 1)
    expect(expandMutate(root, ["src/**"])).toEqual(["src/a.ts"])
  })
})

describe("getFileOfTarget and getFilesOfTargets", () => {
  it("name the file of a target, with or without ranges", () => {
    expect(getFileOfTarget("src/a.ts")).toBe("src/a.ts")
    expect(getFileOfTarget("src/a.ts:1-10")).toBe("src/a.ts")
    expect(getFileOfTarget("src/a.ts:1-10,src/a.ts:20:1-30:4")).toBe("src/a.ts")
  })

  it("do not take a colon followed by something other than a range for one", () => {
    expect(getFileOfTarget("src/a:1.ts")).toBe("src/a:1.ts")
    expect(getFileOfTarget("src/a:x-y.ts")).toBe("src/a:x-y.ts")
    expect(getFileOfTarget("src/a:1-.ts")).toBe("src/a:1-.ts")
  })

  it("list each file once, sorted", () => {
    expect(getFilesOfTargets(["src/b.ts", "src/a.ts:1-2,src/a.ts:5-6", "src/b.ts"])).toEqual([
      "src/a.ts",
      "src/b.ts",
    ])
  })
})

describe("getShardMutation", () => {
  const sizes: Record<string, number> = {
    "src/big.ts": 100,
    "src/mid.ts": 60,
    "src/small.ts": 40,
    "src/tiny.ts": 1,
  }
  const files = Object.keys(sizes)
  const getSizeOf = (file: string): number => sizes[file] as number

  it("gives each shard a disjoint part and together all the files", () => {
    const parts = [1, 2].map((index) =>
      getShardMutation({ spec: `${String(index)}/2`, files, sizeOf: getSizeOf }),
    )
    const lists = parts.map((part) => part.args[1]?.split(",") ?? [])
    expect([...lists[0]!, ...lists[1]!].sort()).toEqual([...files].sort())
    expect(lists[0]!.filter((file) => lists[1]!.includes(file))).toEqual([])
  })

  it("balances by size, heaviest first", () => {
    const first = getShardMutation({ spec: "1/2", files, sizeOf: getSizeOf })
    const second = getShardMutation({ spec: "2/2", files, sizeOf: getSizeOf })
    expect(first.args).toEqual(["--mutate", "src/big.ts,src/tiny.ts"])
    expect(second.args).toEqual(["--mutate", "src/mid.ts,src/small.ts"])
  })

  it("restricts the run to the shard and keys the restriction by the selector and the files", () => {
    const part = getShardMutation({ spec: "1/2", files, sizeOf: getSizeOf })
    expect(part).toEqual({
      skip: false,
      args: ["--mutate", "src/big.ts,src/tiny.ts"],
      key: "shard 1/2: src/big.ts,src/tiny.ts",
    })
  })

  it("runs every file as one shard of one", () => {
    const part = getShardMutation({ spec: "1/1", files, sizeOf: getSizeOf })
    expect(part.args[1]?.split(",").sort()).toEqual([...files].sort())
  })

  it("is the same plan every time", () => {
    expect(getShardMutation({ spec: "2/3", files, sizeOf: getSizeOf })).toEqual(
      getShardMutation({ spec: "2/3", files: [...files].reverse(), sizeOf: getSizeOf }),
    )
  })

  it("refuses a selector that is not i/n", () => {
    expect(() => getShardMutation({ spec: "two", files, sizeOf: getSizeOf })).toThrow(
      /IPC_MUTATION_SHARD/,
    )
    expect(() => getShardMutation({ spec: "0/2", files, sizeOf: getSizeOf })).toThrow(
      /IPC_MUTATION_SHARD/,
    )
    expect(() => getShardMutation({ spec: "3/2", files, sizeOf: getSizeOf })).toThrow(
      /IPC_MUTATION_SHARD/,
    )
  })

  it("names the selector's problem, not only that there is one", () => {
    expect(() => getShardMutation({ spec: "3/2", files, sizeOf: getSizeOf })).toThrow(/3/)
  })

  it("refuses more shards than files, because an empty shard would have no report to merge", () => {
    expect(() => getShardMutation({ spec: "1/5", files, sizeOf: getSizeOf })).toThrow(/4 file/)
  })

  it("allows as many slices as there are files", () => {
    const parts = [1, 2, 3, 4].map((index) =>
      getShardMutation({ spec: `${String(index)}/4`, files, sizeOf: getSizeOf }),
    )
    expect(parts.map((part) => part.args[1]?.split(",").length)).toEqual([1, 1, 1, 1])
  })

  it("keeps a target's ranges in the shard that mutates it", () => {
    const ranged = ["src/a.ts:1-10,src/a.ts:20-30", "src/b.ts"]
    const part = getShardMutation({ spec: "1/2", files: ranged, sizeOf: (target) => target.length })
    const other = getShardMutation({
      spec: "2/2",
      files: ranged,
      sizeOf: (target) => target.length,
    })
    expect([String(part.args[1]), String(other.args[1])].sort()).toEqual([
      "src/a.ts:1-10,src/a.ts:20-30",
      "src/b.ts",
    ])
  })

  it("refuses a package with nothing to mutate", () => {
    expect(() => getShardMutation({ spec: "1/1", files: [], sizeOf: getSizeOf })).toThrow(
      /nothing to mutate/,
    )
  })
})

describe("loadStrykerConfig", () => {
  const candidates = ["stryker.config.mjs", "stryker.config.json"]

  it("loads the package's own ES module config", async () => {
    put("stryker.config.mjs", 0)
    writeFileSync(
      path.join(root, "stryker.config.mjs"),
      'export default { mutate: ["src/a.ts"] }\n',
    )
    expect(await loadStrykerConfig(root, candidates, undefined)).toEqual({ mutate: ["src/a.ts"] })
  })

  it("loads a JSON config in a real Node process, where importing it would fail", () => {
    writeFileSync(path.join(root, "stryker.config.json"), '{ "mutate": ["src/j.ts"] }')
    const module = path.join(import.meta.dirname, "..", "scripts", "mutation", "shard.mjs")
    const result = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { loadStrykerConfig } from ${JSON.stringify(pathToFileURL(module).href)}
console.log(JSON.stringify(await loadStrykerConfig(${JSON.stringify(root)}, ["stryker.config.json"], undefined)))`,
      ],
      { encoding: "utf8" },
    )
    expect(result.stderr).toBe("")
    expect(JSON.parse(result.stdout)).toEqual({ mutate: ["src/j.ts"] })
  })

  it("prefers the first candidate that exists", async () => {
    writeFileSync(path.join(root, "stryker.config.mjs"), 'export default { mutate: ["m"] }\n')
    writeFileSync(path.join(root, "stryker.config.json"), '{ "mutate": ["j"] }')
    expect(await loadStrykerConfig(root, candidates, undefined)).toEqual({ mutate: ["m"] })
  })

  it("uses the fallback config when the package has none", async () => {
    const fallback = path.join(root, "bundled.mjs")
    writeFileSync(fallback, 'export default { mutate: ["src/**/*.ts"] }\n')
    expect(await loadStrykerConfig(root, candidates, fallback)).toEqual({
      mutate: ["src/**/*.ts"],
    })
  })

  it("has nothing to load when there is no config at all", async () => {
    expect(await loadStrykerConfig(root, candidates, undefined)).toBeUndefined()
  })

  it("reads a config module that exports the object by name instead of as the default", async () => {
    writeFileSync(path.join(root, "stryker.config.mjs"), 'export const mutate = ["src/n.ts"]\n')
    expect(await loadStrykerConfig(root, candidates, undefined)).toMatchObject({
      mutate: ["src/n.ts"],
    })
  })
})
