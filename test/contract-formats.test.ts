import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { SaxesParser } from "saxes"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { FORMATS } from "../scripts/contract-formats.mjs"
import { COMMANDS, getHelpText } from "../scripts/contract-help.mjs"
import { parseFormat } from "../scripts/contract-options.mjs"
import { REPORT_DIR, runContract } from "../scripts/contract-run.mjs"

const ROOT = path.resolve(import.meta.dirname, "..")
let cwd: string
beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), "ipc-formats-"))
  process.exitCode = undefined
})
afterEach(() => {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  process.exitCode = undefined
})

const CONFIG = { checks: { Lint: {}, Tests: {} } }
function getFakeRun(rationales: Record<string, [string, string]>) {
  return (_config: unknown, options?: { checks: readonly string[] }) => {
    const ids = options?.checks ?? Object.keys(rationales)
    const checks = Object.fromEntries(
      ids.map((id) => [id, { outcome: rationales[id]?.[0], rationale: rationales[id]?.[1] }]),
    )
    return Promise.resolve({
      evidence: {
        version: 1,
        startedAt: "2026-01-01T00:00:00.000Z",
        completedAt: "2026-01-01T00:00:01.000Z",
        durationMs: 1000,
        checks: Object.fromEntries(ids.map((id) => [id, { durationMs: 250 }])),
      },
      verdict: { passed: !ids.some((id) => rationales[id]?.[0] === "fail"), checks },
    })
  }
}

async function run(argv: string[]) {
  let text = ""
  const result = await runContract({
    runRepoContract: getFakeRun({
      Lint: ["fail", "Lint: 1 error\nsrc/a.ts:4:2 bad"],
      Tests: ["pass", "ok"],
    }) as never,
    config: CONFIG,
    cwd,
    title: "Self",
    argv,
    env: {},
    out: { write: (chunk: string) => (text += chunk) },
    prepare: () => undefined,
  })
  return { text, result }
}

describe("parseFormat()", () => {
  it("is undefined for the console report, and json for --json", () => {
    expect(parseFormat([])).toBeUndefined()
    expect(parseFormat(["--json"])).toBe("json")
  })

  it("reads --format <name> and --format=<name>", () => {
    expect(parseFormat(["--format", "sarif"])).toBe("sarif")
    expect(parseFormat(["--format=junit"])).toBe("junit")
    expect(parseFormat(["--format", "json", "--json"])).toBe("json")
  })

  it("refuses a name that is no format, saying which are", () => {
    expect(() => parseFormat(["--format", "xml"])).toThrow(
      'must be one of json, sarif, junit, not "xml". Name one of them.',
    )
    expect(() => parseFormat(["--format"])).toThrow('not "". Name one of them.')
  })

  it("refuses --json with another format", () => {
    expect(() => parseFormat(["--json", "--format", "sarif"])).toThrow(
      "--json and --format sarif ask for different output. Give --format sarif alone, or --json alone.",
    )
  })
})

describe("runContract() with --format", () => {
  it("writes report.sarif and junit.xml on every run, beside report.json", async () => {
    await run([])
    const dir = path.join(cwd, REPORT_DIR)
    const sarif = JSON.parse(readFileSync(path.join(dir, "report.sarif"), "utf8"))
    expect(sarif.version).toBe("2.1.0")
    expect(sarif.runs[0].results.map((r: { ruleId: string }) => r.ruleId)).toEqual(["Lint"])
    const junit = readFileSync(path.join(dir, "junit.xml"), "utf8")
    expect(junit).toContain('<testcase classname="Self" name="Lint"')
    expect(junit).toContain('<testcase classname="Self" name="Tests"')
  })

  it("prints the SARIF log and nothing else for --format sarif, and the file is the same text", async () => {
    const { text, result } = await run(["--format", "sarif"])
    expect(result.passed).toBe(false)
    const log = JSON.parse(text)
    expect(log.runs[0].tool.driver.name).toBe("internal-package-contract")
    expect(log.runs[0].tool.driver.version).toBe(
      JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version,
    )
    expect(log.runs[0].results[0].locations[0].physicalLocation.region).toEqual({
      startLine: 4,
      startColumn: 2,
    })
    expect(readFileSync(path.join(cwd, REPORT_DIR, "report.sarif"), "utf8")).toBe(text)
    expect(process.exitCode).toBe(1)
  })

  it("prints the JUnit document and nothing else for --format junit, and the file is the same text", async () => {
    const { text } = await run(["--format", "junit"])
    expect(
      text.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="Self" '),
    ).toBe(true)
    const parser = new SaxesParser()
    parser.on("error", (error) => {
      throw error
    })
    parser.write(text).close()
    expect(readFileSync(path.join(cwd, REPORT_DIR, "junit.xml"), "utf8")).toBe(text)
  })

  it("prints the report with the exceptions for --format json, as --json does", async () => {
    const json = await run(["--format", "json"])
    const legacy = await run(["--json"])
    for (const { text } of [json, legacy]) {
      expect(JSON.parse(text)).toMatchObject({ version: 1, passed: false })
      expect(JSON.parse(text).exceptions).toBeDefined()
    }
  })

  it("refuses a bad --format before any check runs", async () => {
    await expect(run(["--format", "pdf"])).rejects.toThrow("--format must be one of")
  })
})

describe("the command line", () => {
  it("prints each format on stdout through the real entry point's help", () => {
    const help = spawnSync(process.execPath, [path.join(ROOT, "bin/contract.mjs"), "--help"], {
      encoding: "utf8",
    })
    expect(help.status).toBe(0)
    expect(help.stdout).toContain("--format <name>")
    for (const name of FORMATS) expect(help.stdout).toContain(name)
  })
})

describe("the help text", () => {
  const text = getHelpText()
  const none = COMMANDS.find((command) => command.name === "(none)")

  it("names --format and every format it takes", () => {
    const option = none?.options?.find(([flag]) => flag === "--format <name>")
    expect(option).toBeDefined()
    for (const name of FORMATS) expect(option?.[1]).toContain(name)
    expect(none?.usage).toContain("--format <name>")
  })

  it("names the files a run writes and where the JSON Schemas are", () => {
    for (const file of [
      "report.json",
      "report.sarif",
      "junit.xml",
      "evidence.json",
      "summary.md",
    ]) {
      expect(text).toContain(file)
    }
    expect(text).toContain("@maverickcer/internal-package-contract/schemas/<name>.schema.json")
  })
})

// The formats and schemas are documented in docs/customizing.md, which the README links.
describe("the customizing page", () => {
  const readme = readFileSync(path.join(ROOT, "docs", "customizing.md"), "utf8")

  it("documents the files, the formats and the schemas the code writes", () => {
    for (const word of [
      "report.sarif",
      "junit.xml",
      "--format sarif",
      "SARIF 2.1.0",
      "JUnit XML",
      "JSON Schema 2020-12",
      "schemas/",
    ]) {
      expect(readme, word).toContain(word)
    }
    for (const name of FORMATS) expect(readme).toContain(`\`${name}\``)
  })

  it("lists a schema for every file under schemas/", async () => {
    const { readdirSync } = await import("node:fs")
    const files = readdirSync(path.join(ROOT, "schemas")).filter((f) => f.endsWith(".schema.json"))
    for (const file of files) {
      const documented = file.startsWith("exceptions-") ? "exceptions-<registry>.schema.json" : file
      expect(readme, file).toContain(documented)
    }
  })
})
