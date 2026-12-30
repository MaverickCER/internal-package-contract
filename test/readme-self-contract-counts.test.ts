import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { createStandardChecks } from "../checks/standard.js"
import config from "../repo-contract.config.js"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const README = readFileSync(path.join(ROOT, "README.md"), "utf8")
const CI_PAGE = readFileSync(path.join(ROOT, "docs", "ci.md"), "utf8")
const SECURITY = readFileSync(path.join(ROOT, "SECURITY.md"), "utf8")
// Built once while the file loads, as `contract.ts` builds it. Mutation testing then treats the
// standard's option values as static: these tests count ids, which cannot judge an option value.
const STANDARD_IDS = Object.keys(createStandardChecks({}))

describe("docs/ci.md and SECURITY.md: the self-contract's numbers", () => {
  it("states in its opening how many checks the standard holds", () => {
    expect(README).toContain(
      `Together they are **the standard**: ${String(STANDARD_IDS.length)} checks`,
    )
  })

  it("states how many checks this repository runs and how many standard checks it leaves out", () => {
    const own = Object.keys(config.checks)
    const notRun = STANDARD_IDS.filter((id) => !own.includes(id))
    expect(CI_PAGE).toContain(
      `Whether the standard passes its own standard: ${String(own.length)} checks from \`repo-contract.config.ts\``,
    )
    expect(CI_PAGE).toContain(`${String(notRun.length)} standard checks are not run here`)
  })

  it("states in SECURITY.md how many checks this repository runs on itself and how many it leaves out", () => {
    const own = Object.keys(config.checks)
    const notRun = STANDARD_IDS.filter((id) => !own.includes(id))
    expect(SECURITY).toContain(`This repository runs ${String(own.length)} checks on itself`)
    expect(SECURITY).toMatch(
      new RegExp(`each of the\\s+${String(notRun.length)}\\s+standard checks it leaves out`),
    )
  })
})

describe("CONTRIBUTING.md: the main ruleset's required checks", () => {
  const getNames = (text: string): string[] =>
    [...text.matchAll(/`([a-z0-9-]+)`/g)].map((match) => match[1] as string)
  const getRequired = (doc: string): string[] =>
    getNames(
      /requires .*? and the ((?:`[a-z0-9-]+`(?:, | and ))+`[a-z0-9-]+`) status checks/.exec(
        doc.replace(/\s+/g, " "),
      )?.[1] ?? "",
    )
  const contributing = readFileSync(path.join(ROOT, "CONTRIBUTING.md"), "utf8").replace(/\s+/g, " ")

  it("names every job of this repository's CI workflow, as required or as advisory", () => {
    const advisory = getNames(/(`[a-z0-9-]+`) is advisory/.exec(contributing)?.[1] ?? "")
    // A job the ruleset does not require by name, but that `self-check` waits on and fails with.
    const gated = getNames(
      /gate through `self-check`[^:]*: ([^.]+)\./.exec(contributing)?.[1] ?? "",
    )
    // A job that runs only once the gates pass, and so is no status check a pull request waits on.
    const after = getNames(
      /(`[a-z0-9-]+`) runs only after `self-check` passes/.exec(contributing)?.[1] ?? "",
    )
    const ci = readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8")
    const jobs = [...(ci.split(/^jobs:$/m)[1] ?? "").matchAll(/^ {2}([a-z0-9-]+):$/gm)].map(
      (match) => match[1] as string,
    )
    expect(getRequired(contributing)).toContain("contract")
    expect([...getRequired(contributing), ...advisory, ...gated, ...after].sort()).toEqual(
      jobs.sort(),
    )
  })

  it("matches the required checks SECURITY.md lists for the same ruleset", () => {
    expect(getRequired(SECURITY)).toEqual(getRequired(contributing))
  })
})

describe("the self-contract's Duplication command", () => {
  it("passes jscpd one --ignore holding the standard's and this repository's globs, and keeps every other flag", async () => {
    const { DUPLICATION_IGNORE, DUPLICATION_CHECK } = await import("../checks/duplication.js")
    const { ENTRY_SHELLS, NON_RUNTIME, SCOPE_DIRS, SCOPE_FILES } = await import("../scope.mjs")
    const run = config.checks.Duplication?.run as readonly string[]
    expect(run).toEqual([
      "jscpd",
      ...SCOPE_DIRS,
      ...SCOPE_FILES,
      "--ignore",
      [...DUPLICATION_IGNORE, ...NON_RUNTIME, ...ENTRY_SHELLS].join(","),
      "--reporters",
      "json",
      "--output",
      "reports/jscpd",
      "--silent",
    ])
    expect(run.filter((arg) => arg === "--ignore")).toHaveLength(1)
    // Every flag of the consumer run but its own --ignore pair reaches the self-contract's run.
    const consumer = DUPLICATION_CHECK.run as readonly string[]
    const at = consumer.indexOf("--ignore")
    const kept = consumer.slice(2).filter((_, i) => i !== at - 2 && i !== at - 1)
    expect(run.slice(-kept.length)).toEqual(kept)
  })
})
