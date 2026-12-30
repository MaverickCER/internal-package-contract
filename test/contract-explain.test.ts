import { spawnSync } from "node:child_process"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { checkDocs, run } from "../scripts/contract-explain.mjs"
import { COMMANDS, getHelpText, getRankedNames } from "../scripts/contract-help.mjs"

const ROOT = path.resolve(import.meta.dirname, "..")
const BIN = path.join(ROOT, "bin", "contract.mjs")

function explain(argv: string[]) {
  const out: string[] = []
  const err: string[] = []
  const code = run(argv, ROOT, { writeOut: (t) => out.push(t), writeError: (t) => err.push(t) })
  return { code, out: out.join(""), err: err.join("") }
}

describe("--explain <Check>", () => {
  it("prints the check's doc comment and exits 0", () => {
    const { code, out, err } = explain(["--explain", "Prose"])
    expect(code).toBe(0)
    expect(err).toBe("")
    expect(out).toContain("Prose (checks/prose.ts)")
    expect(out).toContain("Reads, through `scripts/check-prose.mjs`")
    expect(out).toContain("Fails on any such dash")
    expect(out).toContain("Runs in the consumer `contract` job")
  })

  it("accepts --explain=<Check>", () => {
    expect(explain(["--explain=Prose"]).out).toContain("Prose (checks/prose.ts)")
  })

  it("finds a check that shares its file with others", () => {
    expect(explain(["--explain", "Build"]).code).toBe(0)
  })

  it("explains every check a doc comment claims, naming its sections", () => {
    for (const name of checkDocs(path.join(ROOT, "checks")).keys()) {
      const { code, out } = explain(["--explain", name, "--json"])
      expect(code, name).toBe(0)
      const report = JSON.parse(out)
      expect(report.check).toBe(name)
      expect(report.file).toMatch(/^checks\/[a-z-]+\.ts$/)
      expect(report.summary.length).toBeGreaterThan(10)
    }
  })

  it("prints JSON with the sections of the comment", () => {
    const { code, out } = explain(["--explain", "Prose", "--json"])
    expect(code).toBe(0)
    const report = JSON.parse(out)
    expect(report).toMatchObject({ ok: true, check: "Prose", file: "checks/prose.ts" })
    expect(report.sections.reads).toMatch(/^Reads, through/)
    expect(report.sections.failsWhen).toMatch(/^Fails on any such dash/)
    expect(report.sections.exceptions).toMatch(/^Exceptions: none/)
    expect(report.sections.runsIn).toMatch(/^Runs in the consumer/)
    expect(report.comment).toContain("Limit: it judges one punctuation habit")
  })

  it("exits 1 for an unknown name and lists the closest names", () => {
    const { code, out, err } = explain(["--explain", "Prse"])
    expect(code).toBe(1)
    expect(out).toBe("")
    expect(err).toContain('"Prse" is not a check')
    expect(err).toMatch(/Closest: Prose,/)
  })

  it("lists the closest names in JSON too", () => {
    const { code, out } = explain(["--explain", "Prse", "--json"])
    expect(code).toBe(1)
    const report = JSON.parse(out)
    expect(report.ok).toBe(false)
    expect(report.closest[0]).toBe("Prose")
    expect(report.closest).toHaveLength(3)
  })

  it("exits 1 and says what to run when no name follows", () => {
    const { code, err } = explain(["--explain"])
    expect(code).toBe(1)
    expect(err).toContain("--explain needs a check name. Run")
    expect(explain(["--explain", "--json"]).code).toBe(1)
  })

  it("is reached through the executable", () => {
    const ran = spawnSync(process.execPath, [BIN, "--explain", "Prose"], { encoding: "utf8" })
    expect(ran.status).toBe(0)
    expect(ran.stdout).toContain("Prose (checks/prose.ts)")
    const bad = spawnSync(process.execPath, [BIN, "--explain", "Nope"], { encoding: "utf8" })
    expect(bad.status).toBe(1)
    expect(bad.stderr).toContain("Closest:")
  })
})

describe("getRankedNames", () => {
  it("returns the nearest names first and no more than asked", () => {
    expect(getRankedNames("lint", ["Format", "Lint", "Tests"], 2)).toEqual(["Lint", "Tests"])
  })
})

describe("--explain in the help", () => {
  it("is listed with the run options and in the synopsis", () => {
    expect(getHelpText()).toContain("--explain <Check>")
    const daily = COMMANDS.find((command) => command.name === "(none)")
    expect(daily?.usage).toContain("[--explain <Check>]")
  })
  it("is documented in docs/customizing.md", async () => {
    const { readFileSync } = await import("node:fs")
    expect(readFileSync(path.join(ROOT, "docs", "customizing.md"), "utf8")).toContain(
      "--explain <Check>",
    )
  })
})
