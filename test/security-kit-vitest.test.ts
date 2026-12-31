// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it } from "vitest"

import { describeKit, listKitTests } from "../security/vitest.js"
import { CATEGORY_IDS, type Case, type CategoryId, type Kit } from "../security/types.js"
import { REPORT_DIR } from "../security/report.js"

const REASON = "No HTTP surface: the package exports functions only."

const getPassing = (id: string, category: CategoryId): Case => ({
  id,
  category,
  sources: ["CWE-1321"],
  run: async () => ({ ok: true }),
})

/** A kit that runs one category and skips the rest with a valid reason. */
const completeKit = (cases: readonly Case[]): Kit => {
  const run = new Set(cases.map((item) => item.category))
  return {
    cases,
    skip: Object.fromEntries(CATEGORY_IDS.filter((id) => !run.has(id)).map((id) => [id, REASON])),
  }
}

const getRejection = async (work: () => Promise<void>): Promise<string> => {
  try {
    await work()
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  return ""
}

describe("listKitTests", () => {
  it("passes the completeness test for a kit that runs or skips every category", async () => {
    const [complete] = listKitTests(
      completeKit([getPassing("prototype-pollution/a", "prototype-pollution")]),
    )
    expect(complete?.title).toBe("every category is run or skipped with a reason")
    expect(await getRejection(() => (complete as { run(): Promise<void> }).run())).toBe("")
  })

  it("fails one test that lists every problem when a category is neither run nor skipped", async () => {
    const [complete] = listKitTests({
      cases: [getPassing("prototype-pollution/a", "prototype-pollution")],
      skip: { uploads: "later" },
    })
    const message = await getRejection(() => (complete as { run(): Promise<void> }).run())
    expect(message).toContain("problem(s)")
    expect(message).toContain('"authn-authz" is neither run nor skipped')
    expect(message).toContain('The skip reason for "uploads"')
    // Every category but the one run is a problem: the rest are missing, and "uploads" has a deferring reason.
    expect(message.split("\n").filter((line) => line.startsWith("- ")).length).toBe(
      CATEGORY_IDS.length - 1,
    )
  })

  it("fails on a repeated case id", async () => {
    const tests = listKitTests(
      completeKit([
        getPassing("prototype-pollution/a", "prototype-pollution"),
        getPassing("prototype-pollution/a", "prototype-pollution"),
      ]),
    )
    const message = await getRejection(() => (tests[1] as { run(): Promise<void> }).run())
    expect(message).toContain("prototype-pollution/a")
    expect(message).toContain("unique id")
  })

  it("makes one test for each case, titled by its id", () => {
    const tests = listKitTests(
      completeKit([
        getPassing("prototype-pollution/a", "prototype-pollution"),
        getPassing("prototype-pollution/b", "prototype-pollution"),
      ]),
    )
    expect(tests.map((item) => item.title).slice(2)).toEqual([
      "prototype-pollution/a",
      "prototype-pollution/b",
    ])
  })

  it("fails a case with what was observed, the fix and the sources", async () => {
    const failing: Case = {
      id: "prototype-pollution/bad",
      category: "prototype-pollution",
      sources: ["CWE-1321", "ASVS v5.0.0 15.3.6"],
      run: async () => ({
        ok: false,
        observed: "role changed to admin",
        fix: "Read own fields only.",
      }),
    }
    const tests = listKitTests(completeKit([failing]))
    const message = await getRejection(() => (tests[2] as { run(): Promise<void> }).run())
    expect(message).toBe(
      "role changed to admin\nFix: Read own fields only.\nSources: CWE-1321, ASVS v5.0.0 15.3.6",
    )
  })

  it("fails, not crashes, a case that throws", async () => {
    const throwing: Case = {
      id: "prototype-pollution/throws",
      category: "prototype-pollution",
      sources: ["CWE-1321"],
      run: async () => {
        throw new Error("adapter broke")
      },
    }
    const message = await getRejection(() =>
      (listKitTests(completeKit([throwing]))[2] as { run(): Promise<void> }).run(),
    )
    expect(message).toContain("adapter broke")
    expect(message).toContain("must never throw")
  })
})

// In order: the last test reads the record the registered tests write.
describe("describeKit registers the kit's tests", { shuffle: false }, () => {
  // A folder of its own for the record, so the suite never writes into the tree it runs in.
  const root = mkdtempSync(path.join(tmpdir(), "ipc-describe-kit-"))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  describeKit(completeKit([getPassing("prototype-pollution/registered", "prototype-pollution")]), {
    name: "passing kit",
    root,
  })
  it("writes the record under the root it is given, not the working directory", () => {
    expect(existsSync(path.join(root, REPORT_DIR))).toBe(true)
    expect(
      readdirSync(path.join(root, REPORT_DIR)).filter((name) => name.endsWith(".json")),
    ).toHaveLength(1)
  })
})
