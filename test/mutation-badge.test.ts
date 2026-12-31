import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  getDetailsPathOf,
  getMutationBadge,
  getMutationDetails,
  getMutationScore,
  run,
} from "../scripts/badges/mutation-badge.mjs"

const report = (...statuses: string[]) => ({
  files: {
    "a.ts": { mutants: statuses.slice(0, 2).map((status) => ({ status })) },
    "b.ts": { mutants: statuses.slice(2).map((status) => ({ status })) },
  },
})

describe("getMutationScore", () => {
  it("counts Killed, RuntimeError and CompileError as detected", () => {
    expect(getMutationScore(report("Killed", "RuntimeError", "CompileError"))).toBe(100)
  })
  it("keeps Survived, NoCoverage and Timeout in the denominator", () => {
    expect(getMutationScore(report("Killed", "Survived", "NoCoverage", "Timeout"))).toBe(25)
  })
  it("drops Ignored mutants from the denominator", () => {
    expect(getMutationScore(report("Killed", "Ignored", "Ignored", "Survived"))).toBe(50)
  })
  it("has no score when nothing was applicable", () => {
    expect(getMutationScore(report("Ignored"))).toBeUndefined()
    expect(getMutationScore({})).toBeUndefined()
    expect(getMutationScore({ files: { "a.ts": {} } })).toBeUndefined()
  })
})

describe("getMutationBadge", () => {
  it("is a shields endpoint with one decimal", () => {
    expect(getMutationBadge(100)).toEqual({
      schemaVersion: 1,
      label: "mutation",
      message: "100.0% (detected of applicable)",
      color: "brightgreen",
    })
    expect(getMutationBadge(87.456).message).toBe("87.5% (detected of applicable)")
  })
  it("turns yellow below 95 and red below 80, exactly at the boundaries", () => {
    expect(getMutationBadge(95).color).toBe("brightgreen")
    expect(getMutationBadge(94.9).color).toBe("yellow")
    expect(getMutationBadge(80).color).toBe("yellow")
    expect(getMutationBadge(79.9).color).toBe("red")
  })
})

describe("getDetailsPathOf", () => {
  it("puts the details beside the badge, named for what they are", () => {
    expect(getDetailsPathOf("docs/mutation-badge.json")).toBe("docs/mutation.json")
    expect(getDetailsPathOf("x/b.json")).toBe("x/b.details.json")
    expect(getDetailsPathOf("x/b")).toBe("x/b.details.json")
    expect(getDetailsPathOf("x/b.json.json")).toBe("x/b.json.details.json")
    expect(getDetailsPathOf("a-badge.json/b.json")).toBe("a-badge.json/b.details.json")
    expect(getDetailsPathOf("x-badge.json-badge.json")).toBe("x-badge.json.json")
  })
})

describe("getMutationDetails", () => {
  it("repeats the score, says what it is, and counts the mutants of each status it is made of", () => {
    const statuses = [
      "Killed",
      "Killed",
      "RuntimeError",
      "CompileError",
      "Survived",
      "NoCoverage",
      "Timeout",
      "Ignored",
      "Ignored",
    ]
    const details = getMutationDetails(
      {
        files: {
          "a.ts": { mutants: statuses.slice(0, 5).map((status) => ({ status })) },
          "b.ts": { mutants: statuses.slice(5).map((status) => ({ status })) },
        },
      },
      57.14,
    )
    expect(details).toEqual({
      schemaVersion: 1,
      headline: {
        value: 57.1,
        statistic: "share",
        of: "applicable mutants",
        meaning:
          "The share of applicable mutants the tests detect. A mutant is a small deliberate change to the code; the tests detect it by failing. Killed, runtime-error and compile-error mutants count as detected; ignored mutants are left out; survived, uncovered and timed-out mutants count against the score, a timeout exactly like a survivor.",
      },
      detected: 4,
      applicable: 7,
      byStatus: {
        Killed: 2,
        RuntimeError: 1,
        CompileError: 1,
        Survived: 1,
        NoCoverage: 1,
        Timeout: 1,
        Ignored: 2,
      },
    })
  })

  it("reads a report with no files, or files with no mutants, as having none", () => {
    expect(getMutationDetails({}, 0)).toMatchObject({ detected: 0, applicable: 0 })
    expect(getMutationDetails({}, 0).byStatus).toEqual({})
    expect(getMutationDetails({ files: { "a.ts": {} } }, 0).byStatus).toEqual({})
  })
})

describe("run", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-mutbadge-"))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const getIo = () => {
    const out: string[] = []
    const err: string[] = []
    return {
      out,
      err,
      io: { writeOut: (t: string) => out.push(t), writeError: (t: string) => err.push(t) },
    }
  }
  const put = (file: string, value: unknown) => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    writeFileSync(path.join(dir, file), typeof value === "string" ? value : JSON.stringify(value))
  }

  it("writes the badge to the default paths and says what it scored", () => {
    put("reports/mutation/mutation.json", report("Killed", "Killed", "Killed", "Survived"))
    const { io: sinks, out, err } = getIo()
    expect(run([], dir, sinks)).toBe(0)
    expect(out).toEqual([
      "[mutation-badge] wrote docs/mutation-badge.json and docs/mutation.json (75.0%)\n",
    ])
    expect(err).toEqual([])
    expect(JSON.parse(readFileSync(path.join(dir, "docs/mutation-badge.json"), "utf8"))).toEqual({
      schemaVersion: 1,
      label: "mutation",
      message: "75.0% (detected of applicable)",
      color: "red",
    })
    expect(readFileSync(path.join(dir, "docs/mutation-badge.json"), "utf8").endsWith("}\n")).toBe(
      true,
    )
  })
  it("honours --report and --out", () => {
    put("r.json", report("Killed"))
    const { io: sinks, out } = getIo()
    expect(run(["--report", "r.json", "--out", "x/b.json"], dir, sinks)).toBe(0)
    expect(out[0]).toBe("[mutation-badge] wrote x/b.json and x/b.details.json (100.0%)\n")
    expect(JSON.parse(readFileSync(path.join(dir, "x/b.json"), "utf8")).message).toBe(
      "100.0% (detected of applicable)",
    )
    expect(
      JSON.parse(readFileSync(path.join(dir, "x/b.details.json"), "utf8")).headline.value,
    ).toBe(100)
  })
  it("creates a nested output directory", () => {
    put("reports/mutation/mutation.json", report("Killed"))
    const { io: sinks } = getIo()
    expect(run(["--out", "a/b/c/badge.json"], dir, sinks)).toBe(0)
    expect(JSON.parse(readFileSync(path.join(dir, "a/b/c/badge.json"), "utf8")).label).toBe(
      "mutation",
    )
  })
  it("takes each flag's value even when it follows another flag", () => {
    put("r.json", report("Killed"))
    const { io: sinks, out } = getIo()
    expect(run(["--out", "o.json", "--report", "r.json"], dir, sinks)).toBe(0)
    expect(out).toEqual(["[mutation-badge] wrote o.json and o.details.json (100.0%)\n"])
  })
  it("refuses to write from a missing or unparseable report", () => {
    for (const setup of [() => {}, () => put("reports/mutation/mutation.json", "not json")]) {
      setup()
      const { io: sinks, err } = getIo()
      expect(run([], dir, sinks)).toBe(1)
      expect(err).toEqual([
        "[mutation-badge] reports/mutation/mutation.json is missing or not JSON. Run the mutation suite first, so the badge is never written from nothing.\n",
      ])
    }
  })
  it("refuses to score a report with nothing applicable", () => {
    put("reports/mutation/mutation.json", report("Ignored"))
    const { io: sinks, err } = getIo()
    expect(run([], dir, sinks)).toBe(1)
    expect(err).toEqual([
      "[mutation-badge] reports/mutation/mutation.json has no applicable mutants, so there is nothing to score.\n",
    ])
  })
  it.each(["--report", "--out"])(
    "refuses %s as the last argument, saying it needs a path",
    (flag) => {
      const err: string[] = []
      const sinks = { writeOut: () => undefined, writeError: (t: string) => err.push(t) }
      expect(run([flag], "/nonexistent", sinks)).toBe(2)
      expect(err).toEqual([
        `[mutation-badge] ${flag} needs a path after it\nUsage: run-mutation-badge [--report reports/mutation/mutation.json] [--out docs/mutation-badge.json]\n`,
      ])
    },
  )
  it("rejects an unknown argument with the usage line", () => {
    const { io: sinks, err } = getIo()
    expect(run(["--nope"], dir, sinks)).toBe(2)
    expect(err).toEqual([
      "[mutation-badge] unknown argument: --nope\nUsage: run-mutation-badge [--report reports/mutation/mutation.json] [--out docs/mutation-badge.json]\n",
    ])
  })
})

describe("run-mutation-badge (entry)", () => {
  it("exits non-zero and explains itself when there is no report", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ipc-mutbadge-entry-"))
    try {
      const script = path.resolve(import.meta.dirname, "../scripts/run-mutation-badge.mjs")
      const result = spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8" })
      expect(result.status).toBe(1)
      expect(result.stderr).toContain("is missing or not JSON")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
