import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  confirmEvidence,
  confirmTimeouts,
  MAXIMUM_CONFIRMED,
  REASON,
  getSame,
  getStrykerRerun,
  getTimedOut,
} from "../scripts/mutation/confirm-timeouts.mjs"
import type { Mutant, Report } from "../scripts/mutation/confirm-timeouts.mjs"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "confirm-timeouts-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const getMutant = (status: string, line = 10, over: Partial<Mutant> = {}): Mutant => ({
  status,
  mutatorName: "StringLiteral",
  replacement: '""',
  location: { start: { line, column: 5 }, end: { line: line + 1 } },
  ...over,
})
const reportOf = (...mutants: Mutant[]): Report => ({ files: { "a.ts": { mutants } } })

describe("getTimedOut and same", () => {
  it("lists only the mutants that timed out, with the file of each", () => {
    const report: Report = {
      files: {
        "a.ts": { mutants: [getMutant("Killed"), getMutant("Timeout")] },
        "b.ts": { mutants: [getMutant("Timeout", 3)] },
      },
    }
    expect(getTimedOut(report).map(({ file, mutant: m }) => [file, m.location.start.line])).toEqual(
      [
        ["a.ts", 10],
        ["b.ts", 3],
      ],
    )
    expect(getTimedOut({ files: {} })).toEqual([])
  })

  it("calls two mutants the same only when the mutator, replacement, line and column all agree", () => {
    expect(getSame(getMutant("Timeout"), getMutant("Killed"))).toBe(true)
    expect(getSame(getMutant("Timeout"), getMutant("Timeout", 11))).toBe(false)
    expect(getSame(getMutant("Timeout"), getMutant("Timeout", 10, { mutatorName: "Regex" }))).toBe(
      false,
    )
    expect(getSame(getMutant("Timeout"), getMutant("Timeout", 10, { replacement: "x" }))).toBe(
      false,
    )
    const moved = getMutant("Timeout")
    moved.location.start.column = 6
    expect(getSame(getMutant("Timeout"), moved)).toBe(false)
  })
})

describe("confirmTimeouts", () => {
  it("changes a timeout that is caught when run alone, saying why, and runs only the lines it needs", () => {
    const report = reportOf(getMutant("Killed", 1), getMutant("Timeout", 10))
    const asked: unknown[] = []
    const result = confirmTimeouts(report, (file, from, to) => {
      asked.push([file, from, to])
      return reportOf(getMutant("Killed", 10))
    })
    expect(asked).toEqual([["a.ts", 10, 11]])
    expect(result).toEqual({ confirmed: 1, caught: 1 })
    expect(report.files["a.ts"]?.mutants[1]).toMatchObject({
      status: "Killed",
      statusReason: REASON,
    })
    expect(report.files["a.ts"]?.mutants[0]?.statusReason).toBeUndefined()
  })

  it("keeps a timeout that times out again, or that the re-run does not report, or that it cannot run", () => {
    for (const again of [
      reportOf(getMutant("Timeout", 10)),
      reportOf(getMutant("Killed", 99)),
      reportOf(),
      { files: {} },
      undefined,
    ]) {
      const report = reportOf(getMutant("Timeout", 10))
      expect(confirmTimeouts(report, () => again)).toEqual({ confirmed: 1, caught: 0 })
      expect(report.files["a.ts"]?.mutants[0]).toMatchObject({ status: "Timeout" })
    }
    const noStatus = reportOf(getMutant("Timeout", 10))
    const unknown = getMutant("Timeout", 10)
    delete unknown.status
    expect(confirmTimeouts(noStatus, () => reportOf(unknown))).toEqual({ confirmed: 1, caught: 0 })
  })

  it("re-runs each timeout on its own, and none when there are none or too many", () => {
    const calls: number[] = []
    const rerun = (_file: string, from: number): Report => {
      calls.push(from)
      return reportOf(getMutant("Killed", from))
    }
    expect(confirmTimeouts(reportOf(getMutant("Killed")), rerun)).toEqual({
      confirmed: 0,
      caught: 0,
    })
    const two = reportOf(getMutant("Timeout", 1), getMutant("Timeout", 5))
    expect(confirmTimeouts(two, rerun)).toEqual({ confirmed: 2, caught: 2 })
    expect(calls).toEqual([1, 5])
    const limit = reportOf(
      ...Array.from({ length: MAXIMUM_CONFIRMED }, (_, i) => getMutant("Timeout", i + 1)),
    )
    expect(confirmTimeouts(limit, rerun).confirmed).toBe(MAXIMUM_CONFIRMED)
    const tooMany = reportOf(
      ...Array.from({ length: MAXIMUM_CONFIRMED + 1 }, (_, i) => getMutant("Timeout", i + 1)),
    )
    calls.length = 0
    expect(confirmTimeouts(tooMany, rerun)).toEqual({ confirmed: 0, caught: 0 })
    expect(calls).toEqual([])
    expect(MAXIMUM_CONFIRMED).toBe(5)
  })
})

describe("getStrykerRerun", () => {
  const getEvidence = () => path.join(dir, "mutation.json")

  it("runs stryker on those lines alone, cold, and reads the report it wrote where the full run's was", () => {
    const seen: { command: string; args: string[]; options: unknown }[] = []
    writeFileSync(getEvidence(), "the full run's report")
    const rerun = getStrykerRerun(dir, ["run", "--x"], getEvidence(), (command, args, options) => {
      seen.push({ command, args, options })
      expect(existsSync(getEvidence())).toBe(false)
      writeFileSync(getEvidence(), JSON.stringify(reportOf(getMutant("Killed"))))
    })
    expect(rerun("src/a.ts", 7, 9)?.files["a.ts"]?.mutants[0]?.status).toBe("Killed")
    expect(seen).toHaveLength(1)
    expect(seen[0]?.command).toBe("stryker")
    expect(seen[0]?.args.slice(0, 2)).toEqual(["run", "--x"])
    expect(seen[0]?.args.slice(2, 4)).toEqual(["--reporters", "json"])
    expect(seen[0]?.args).toContain("--force")
    expect(seen[0]?.args[seen[0].args.indexOf("--concurrency") + 1]).toBe("1")
    expect(seen[0]?.args[seen[0].args.indexOf("--mutate") + 1]).toBe("src/a.ts:7-9")
    expect(seen[0]?.options).toEqual({ cwd: dir, stdio: "ignore" })
  })

  it("runs when the full run left no report to clear", () => {
    let ran = false
    const rerun = getStrykerRerun(dir, [], getEvidence(), () => {
      ran = true
      writeFileSync(getEvidence(), JSON.stringify(reportOf(getMutant("Killed"))))
    })
    expect(rerun("a.ts", 1, 2)?.files["a.ts"]?.mutants).toHaveLength(1)
    expect(ran).toBe(true)
  })

  it("is nothing when the run wrote no report, or one that is not JSON", () => {
    expect(getStrykerRerun(dir, [], getEvidence(), () => undefined)("a.ts", 1, 2)).toBeUndefined()
    const bad = getStrykerRerun(dir, [], getEvidence(), () => {
      writeFileSync(getEvidence(), "not json")
    })
    expect(bad("a.ts", 1, 2)).toBeUndefined()
  })
})

describe("confirmEvidence", () => {
  it("puts the full run's report back after the re-runs overwrote it, with what they found", () => {
    const file = path.join(dir, "mutation.json")
    writeFileSync(
      file,
      JSON.stringify(reportOf(getMutant("Timeout", 10), getMutant("Survived", 20))),
    )
    const getAgain = (status: string) => () => {
      writeFileSync(file, "a re-run's own report")
      return reportOf(getMutant(status, 10))
    }
    expect(confirmEvidence(file, getAgain("Timeout"))).toEqual({ confirmed: 1, caught: 0 })
    const unchanged = JSON.parse(readFileSync(file).toString()) as Report
    expect(unchanged.files["a.ts"]?.mutants.map((m) => m.status)).toEqual(["Timeout", "Survived"])
    expect(confirmEvidence(file, getAgain("Killed"))).toEqual({ confirmed: 1, caught: 1 })
    const after = JSON.parse(readFileSync(file).toString()) as Report
    expect(after.files["a.ts"]?.mutants[0]).toMatchObject({
      status: "Killed",
      statusReason: REASON,
    })
    expect(after.files["a.ts"]?.mutants[1]?.status).toBe("Survived")
  })

  it("leaves the file alone when there was no timeout to confirm", () => {
    const file = path.join(dir, "mutation.json")
    const original = JSON.stringify(reportOf(getMutant("Killed")), null, 2)
    writeFileSync(file, original)
    expect(confirmEvidence(file, () => undefined)).toEqual({ confirmed: 0, caught: 0 })
    expect(readFileSync(file).toString()).toBe(original)
  })

  it("does nothing when there is no evidence or it is not a report", () => {
    expect(confirmEvidence(path.join(dir, "missing.json"), () => undefined)).toEqual({
      confirmed: 0,
      caught: 0,
    })
    const file = path.join(dir, "bad.json")
    writeFileSync(file, "not json")
    expect(confirmEvidence(file, () => undefined)).toEqual({ confirmed: 0, caught: 0 })
    expect(readFileSync(file).toString()).toBe("not json")
  })
})
