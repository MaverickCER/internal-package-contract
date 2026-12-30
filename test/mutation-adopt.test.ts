import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { adoptReport, reportToAdopt } from "../scripts/mutation/adopt.mjs"

let root: string
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "ipc-adopt-"))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

const getSource = (content: string): string => {
  const file = path.join(root, "merged.json")
  writeFileSync(file, content)
  return file
}
const getEvidence = (): string => path.join(root, "reports", "mutation", "mutation.json")

/** A source with a mutant in it: Stryker's instrumenter finds one, so a report that lacks it is incomplete. */
const MUTABLE = "export const sum = (a: number, b: number): number => a + b\n"
/** A source with no mutant in it: a run over it writes no report entry. */
const MUTANT_FREE = "export type Id = string\n"

describe("reportToAdopt", () => {
  it("is the file the variable names, resolved against the package", () => {
    const pkg = path.resolve("pkg")
    expect(reportToAdopt({ IPC_MUTATION_REPORT: "merged/mutation.json" }, pkg)).toBe(
      path.join(pkg, "merged", "mutation.json"),
    )
  })

  it("keeps an absolute path as it is", () => {
    const absolute = path.resolve("x", "m.json")
    expect(reportToAdopt({ IPC_MUTATION_REPORT: absolute }, path.resolve("pkg"))).toBe(absolute)
  })

  it("is undefined when the variable is unset, empty or blank", () => {
    expect(reportToAdopt({}, "/pkg")).toBeUndefined()
    expect(reportToAdopt({ IPC_MUTATION_REPORT: "" }, "/pkg")).toBeUndefined()
    expect(reportToAdopt({ IPC_MUTATION_REPORT: "  " }, "/pkg")).toBeUndefined()
  })
})

/** Puts a source file in the package and returns the report entry a Stryker run over it would have written. */
const getSourced = (file: string, text: string, status = "Killed") => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  writeFileSync(path.join(root, file), text)
  return { [file]: { language: "typescript", source: text, mutants: [{ id: "1", status }] } }
}
/** Puts a source file in the package that a run writes no report entry for. */
const getUnreported = (file: string, text: string) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  writeFileSync(path.join(root, file), text)
}
const reportOf = (...entries: Record<string, unknown>[]): string =>
  JSON.stringify({ schemaVersion: "2", files: Object.assign({}, ...entries) })

describe("adoptReport", () => {
  it("puts a mutation report where the Mutation check reads it", async () => {
    const text = reportOf(getSourced("src/a.ts", "const a = 1\n"))
    expect(await adoptReport(root, getSource(text), ["src/a.ts"])).toEqual({ ok: true })
    expect(readFileSync(getEvidence(), "utf8")).toBe(text)
  })

  it("replaces a report that was already there", async () => {
    mkdirSync(path.dirname(getEvidence()), { recursive: true })
    writeFileSync(getEvidence(), "{}")
    const text = reportOf(getSourced("src/b.ts", "b"))
    expect(await adoptReport(root, getSource(text), ["src/b.ts"])).toEqual({ ok: true })
    expect(readFileSync(getEvidence(), "utf8")).toBe(text)
  })

  it("removes the evidence a previous run left, whatever it then refuses, so a failure is never judged as a success", async () => {
    getUnreported("src/a.ts", MUTABLE)
    const refusals: [string, string[]][] = [
      [path.join(root, "nope.json"), ["src/a.ts"]],
      [getSource("{ not json"), ["src/a.ts"]],
      [getSource('{"files":{}}'), ["src/a.ts"]],
      [getSource(reportOf(getSourced("src/other.ts", "x"))), ["src/a.ts"]],
    ]
    for (const [report, files] of refusals) {
      mkdirSync(path.dirname(getEvidence()), { recursive: true })
      writeFileSync(getEvidence(), "stale")
      expect(await adoptReport(root, report, files)).toMatchObject({ ok: false })
      expect(() => readFileSync(getEvidence())).toThrow()
    }
  })

  it("refuses a file that is not there", async () => {
    const result = await adoptReport(root, path.join(root, "nope.json"), ["src/a.ts"])
    expect(result).toMatchObject({ ok: false })
    expect((result as { error: string }).error).toContain("nope.json")
  })

  it("refuses a file that is not JSON", async () => {
    const file = getSource("{ not json")
    const result = await adoptReport(root, file, ["src/a.ts"])
    expect((result as { error: string }).error).toContain(file)
    expect((result as { error: string }).error).toMatch(
      /^.+ cannot be read as a mutation report \(.+\)\.$/,
    )
  })

  it("refuses JSON that is not a mutation report, saying what is missing", async () => {
    for (const content of ["[]", "null", "3", '{"files":[]}', '{"files":null}', "{}"]) {
      const file = getSource(content)
      expect(await adoptReport(root, file, ["src/a.ts"])).toEqual({
        ok: false,
        error: `${file} is not a mutation report: it has no \`files\` object.`,
      })
    }
  })

  it("refuses a report with no file in it, since that judges nothing", async () => {
    const file = getSource('{"files":{}}')
    expect(await adoptReport(root, file, ["src/a.ts"])).toEqual({
      ok: false,
      error: `${file} is not a mutation report: it has no file in it.`,
    })
  })

  it("refuses a file entry without mutants and a mutant without a Stryker status", async () => {
    const noMutants = getSource(
      JSON.stringify({ files: { "src/a.ts": { mutants: null, source: "a" } } }),
    )
    expect(await adoptReport(root, noMutants, ["src/a.ts"])).toMatchObject({
      ok: false,
      error: expect.stringContaining("src/a.ts has no `mutants` array"),
    })
    const noStatus = getSource(
      JSON.stringify({ files: { "src/a.ts": { mutants: [{}], source: "a" } } }),
    )
    expect(await adoptReport(root, noStatus, ["src/a.ts"])).toMatchObject({
      ok: false,
      error: expect.stringContaining("status is undefined"),
    })
  })

  it("accepts every status Stryker reports, Ignored included", async () => {
    const statuses = [
      "Killed",
      "Survived",
      "NoCoverage",
      "Timeout",
      "CompileError",
      "RuntimeError",
      "Ignored",
      "Pending",
    ]
    const entries = statuses.map((status, index) =>
      getSourced(`src/f${String(index)}.ts`, "x", status),
    )
    const files = statuses.map((_, index) => `src/f${String(index)}.ts`)
    expect(await adoptReport(root, getSource(reportOf(...entries)), files)).toEqual({ ok: true })
  })

  it("refuses a report that lacks a file this run mutates, which would otherwise go unjudged", async () => {
    const file = getSource(reportOf(getSourced("src/a.ts", "a")))
    getUnreported("src/b.ts", MUTABLE)
    expect(await adoptReport(root, file, ["src/a.ts", "src/b.ts"])).toEqual({
      ok: false,
      error: `${file} was not made from this checkout's plan: it lacks src/b.ts.`,
    })
  })

  it("accepts a report that lacks a file Stryker places no mutant in, since a run writes no entry for it", async () => {
    const text = reportOf(getSourced("src/a.ts", "a"))
    getUnreported("src/types.ts", MUTANT_FREE)
    getUnreported("src/index.ts", 'export { a } from "./a.js"\n')
    expect(
      await adoptReport(root, getSource(text), ["src/a.ts", "src/index.ts", "src/types.ts"]),
    ).toEqual({
      ok: true,
    })
    expect(readFileSync(getEvidence(), "utf8")).toBe(text)
  })

  it("asks only about the files the report lacks, and refuses exactly those with mutants", async () => {
    const file = getSource(reportOf(getSourced("src/a.ts", "a")))
    getUnreported("src/types.ts", MUTANT_FREE)
    getUnreported("src/b.ts", MUTABLE)
    const mutantFree = vi.fn(async (absent: readonly string[]) =>
      absent.filter((name) => name === "src/types.ts"),
    )
    expect(
      await adoptReport(root, file, ["src/b.ts", "src/a.ts", "src/types.ts"], mutantFree),
    ).toEqual({
      ok: false,
      error: `${file} was not made from this checkout's plan: it lacks src/b.ts.`,
    })
    expect(mutantFree).toHaveBeenCalledTimes(1)
    expect(mutantFree).toHaveBeenCalledWith(["src/b.ts", "src/types.ts"])
  })

  it("does not ask when the report lacks nothing", async () => {
    const mutantFree = vi.fn(async () => [])
    expect(
      await adoptReport(
        root,
        getSource(reportOf(getSourced("src/a.ts", "a"))),
        ["src/a.ts"],
        mutantFree,
      ),
    ).toEqual({ ok: true })
    expect(mutantFree).not.toHaveBeenCalled()
  })

  it("refuses, naming the files and the reason, when it cannot be told whether a lacking file has mutants", async () => {
    const file = getSource(reportOf(getSourced("src/a.ts", "a")))
    const result = await adoptReport(root, file, ["src/a.ts", "src/b.ts", "src/c.ts"], async () => {
      throw new Error("no parser for c")
    })
    expect(result).toEqual({
      ok: false,
      error: `${file} lacks src/b.ts, src/c.ts, and whether Stryker would mutate them could not be told: no parser for c`,
    })
    expect(() => readFileSync(getEvidence())).toThrow()
  })

  it("refuses a lacking file that is not on disk, since nothing can be said about it", async () => {
    const file = getSource(reportOf(getSourced("src/a.ts", "a")))
    const result = (await adoptReport(root, file, ["src/a.ts", "src/gone.ts"])) as {
      ok: boolean
      error: string
    }
    expect(result.ok).toBe(false)
    expect(result.error).toContain("gone.ts")
    expect(result.error).toContain("could not be told")
  })

  it("refuses a report with a file this run does not mutate", async () => {
    const file = getSource(reportOf(getSourced("src/a.ts", "a"), getSourced("src/old.ts", "o")))
    expect(await adoptReport(root, file, ["src/a.ts"])).toEqual({
      ok: false,
      error: `${file} was not made from this checkout's plan: it has src/old.ts, which this run does not mutate.`,
    })
  })

  it("lists every file it lacks and every file it has too many of, sorted, however they were given", async () => {
    const file = getSource(reportOf(getSourced("src/z.ts", "z"), getSourced("src/y.ts", "y")))
    getUnreported("src/c.ts", MUTABLE)
    getUnreported("src/d.ts", MUTABLE)
    const result = (await adoptReport(root, file, ["src/d.ts", "src/c.ts"])) as { error: string }
    expect(result.error).toContain(
      "it lacks src/c.ts, src/d.ts; it has src/y.ts, src/z.ts, which this run does not mutate",
    )
  })

  it("lists every file whose text differs, sorted", async () => {
    const file = getSource(reportOf(getSourced("src/b.ts", "b"), getSourced("src/a.ts", "a")))
    writeFileSync(path.join(root, "src", "a.ts"), "A")
    writeFileSync(path.join(root, "src", "b.ts"), "B")
    const result = (await adoptReport(root, file, ["src/b.ts", "src/a.ts"])) as { error: string }
    expect(result.error).toContain(": src/a.ts, src/b.ts differ from the text that was mutated.")
  })

  it("says both when it lacks a file and has another", async () => {
    const file = getSource(reportOf(getSourced("src/old.ts", "o")))
    getUnreported("src/a.ts", MUTABLE)
    const result = (await adoptReport(root, file, ["src/a.ts"])) as { error: string }
    expect(result.error).toContain(
      "it lacks src/a.ts; it has src/old.ts, which this run does not mutate",
    )
  })

  it("refuses a report whose source text is not what is on disk, because it was made from another revision", async () => {
    const file = getSource(reportOf(getSourced("src/a.ts", "const a = 1")))
    writeFileSync(path.join(root, "src", "a.ts"), "const a = 2")
    expect(await adoptReport(root, file, ["src/a.ts"])).toEqual({
      ok: false,
      error: `${file} was not made from this checkout: src/a.ts differ from the text that was mutated.`,
    })
  })

  it("refuses a report whose file has no source text", async () => {
    getSourced("src/a.ts", "a")
    const file = getSource(JSON.stringify({ files: { "src/a.ts": { mutants: [] } } }))
    expect(await adoptReport(root, file, ["src/a.ts"])).toMatchObject({ ok: false })
  })

  it("refuses a report of a file that is no longer on disk", async () => {
    const file = getSource(reportOf(getSourced("src/a.ts", "a")))
    rmSync(path.join(root, "src", "a.ts"))
    expect(await adoptReport(root, file, ["src/a.ts"])).toMatchObject({ ok: false })
  })

  it("does not mind a checkout's line endings", async () => {
    const file = getSource(reportOf(getSourced("src/a.ts", "one\ntwo\n")))
    writeFileSync(path.join(root, "src", "a.ts"), "one\r\ntwo\r\n")
    expect(await adoptReport(root, file, ["src/a.ts"])).toEqual({ ok: true })
  })
})

describe("run-mutation.mjs with IPC_MUTATION_REPORT", () => {
  const script = path.join(import.meta.dirname, "..", "scripts", "run-mutation.mjs")
  const runIn = (report: string, extra: Record<string, string> = {}) =>
    spawnSync(process.execPath, [script], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, IPC_MUTATION_REPORT: report, IPC_MUTATION_SHARD: "", ...extra },
    })

  it("judges the report without running Stryker", () => {
    const text = reportOf(getSourced("src/a.ts", "const a = 1\n"))
    const file = getSource(text)
    const result = runIn(file)
    expect(result.status).toBe(0)
    expect(result.stderr).toContain(`judging the report in ${file}`)
    expect(readFileSync(getEvidence(), "utf8")).toBe(text)
  })

  it("judges a report that lacks the plan's mutant-free files, as a run over them writes none", () => {
    const text = reportOf(getSourced("src/a.ts", "const a = 1\n"))
    getUnreported("src/types.ts", MUTANT_FREE)
    const result = runIn(getSource(text))
    expect(result.stderr).not.toContain("lacks")
    expect(result.status).toBe(0)
    expect(readFileSync(getEvidence(), "utf8")).toBe(text)
  })

  it("fails on a report that lacks a file of the plan with mutants in it", () => {
    const text = reportOf(getSourced("src/a.ts", "const a = 1\n"))
    getUnreported("src/b.ts", MUTABLE)
    const result = runIn(getSource(text))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain("it lacks src/b.ts")
    expect(() => readFileSync(getEvidence())).toThrow()
  })

  it("prefers the report to a shard selector it also inherits, which a single file could not be cut into", () => {
    const file = getSource(reportOf(getSourced("src/a.ts", "a")))
    const result = runIn(file, { IPC_MUTATION_SHARD: "1/2" })
    expect(result.stderr).not.toContain("IPC_MUTATION_SHARD")
    expect(result.status).toBe(0)
  })

  it("fails, saying why, and leaves no evidence, when the report cannot be adopted", () => {
    mkdirSync(path.dirname(getEvidence()), { recursive: true })
    writeFileSync(getEvidence(), "stale")
    const result = runIn(path.join(root, "missing.json"))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain("missing.json")
    expect(() => readFileSync(getEvidence())).toThrow()
  })

  it("fails on a report of other files than this checkout mutates", () => {
    getSourced("src/a.ts", "a")
    const file = getSource(reportOf(getSourced("src/old.ts", "o")))
    rmSync(path.join(root, "src", "old.ts"))
    const result = runIn(file)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain("was not made from this checkout's plan")
  })

  it("fails, and leaves no evidence, when the change affects no source to judge a report against", () => {
    const file = getSource(reportOf(getSourced("src/a.ts", "a")))
    mkdirSync(path.join(root, "reports", "contract"), { recursive: true })
    writeFileSync(
      path.join(root, "reports", "contract", "scope.json"),
      JSON.stringify({
        schemaVersion: 1,
        scope: "affected",
        reason: "test",
        changedFiles: [],
        tests: [],
        sources: [],
        mutate: [],
      }),
    )
    mkdirSync(path.dirname(getEvidence()), { recursive: true })
    writeFileSync(getEvidence(), "stale")
    const result = runIn(file)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain("no source file is affected")
    expect(() => readFileSync(getEvidence())).toThrow()
  })
})
