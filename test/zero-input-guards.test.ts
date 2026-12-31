// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// A scan that read nothing has checked nothing. Every check whose report already counts what it read fails on 0
// instead of passing, and says how to give it something to read.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createArchitectureCheck } from "../checks/architecture.js"
import { createDocumentedImportsCheck } from "../checks/documented-imports.js"
import { DUPLICATION_CHECK } from "../checks/duplication.js"
import { createProseCheck } from "../checks/prose.js"
import { createSuppressionsCheck } from "../checks/suppressions.js"
import { makeContext, makeJsonResult } from "./support.js"

let cwd: string

beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), "ipc-zero-input-"))
  vi.spyOn(process, "cwd").mockReturnValue(cwd)
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(cwd, { recursive: true, force: true })
})

function getJscpdReport(total: Record<string, number>): void {
  mkdirSync(path.join(cwd, "reports", "jscpd"), { recursive: true })
  writeFileSync(
    path.join(cwd, "reports", "jscpd", "jscpd-report.json"),
    JSON.stringify({ duplicates: [], statistics: { total } }),
  )
}

describe("checks that read nothing fail", () => {
  it("Prose fails on 0 files read, and on a report that does not say how many", async () => {
    const getPolicy = (value: unknown) =>
      createProseCheck().policy(makeContext(makeJsonResult(value)))
    const fail = {
      outcome: "fail",
      rationale:
        "Prose: read 0 files, so no prose was checked. It reads the Markdown and code files git tracks; `git add` the package's files (a new repository tracks none), then run the check again.",
    }
    expect(await getPolicy({ ok: true, files: 0, findings: [] })).toEqual(fail)
    expect(await getPolicy({ ok: true })).toEqual(fail)
    expect((await getPolicy({ ok: true, files: 1, findings: [] })).outcome).toBe("pass")
  })

  it("DocumentedImports fails on 0 files read, and still passes an exempt package", async () => {
    const getPolicy = (value: unknown) =>
      createDocumentedImportsCheck().policy(makeContext(makeJsonResult(value)))
    expect(
      await getPolicy({ ok: true, state: "checked", files: 0, imports: 0, problems: [] }),
    ).toEqual({
      outcome: "fail",
      rationale:
        "DocumentedImports: read 0 files, so no documented import was checked. It reads the Markdown and code files git tracks; `git add` the package's files (a new repository tracks none), then run the check again.",
    })
    expect(
      (await getPolicy({ ok: true, state: "checked", files: 1, imports: 0, problems: [] })).outcome,
    ).toBe("pass")
    expect(
      (
        await getPolicy({
          ok: true,
          state: "exempt",
          reason: "this package is private, so no reader installs it by name",
        })
      ).outcome,
    ).toBe("pass")
  })

  it("Suppressions fails on 0 files read", async () => {
    const getPolicy = (files: number) =>
      createSuppressionsCheck().policy(
        makeContext(makeJsonResult({ ok: true, files, suppressions: [] })),
      )
    expect(await getPolicy(0)).toEqual({
      outcome: "fail",
      rationale:
        "Suppressions: read 0 files, so no suppression comment was checked. It reads the files git tracks or would track; check that .gitignore does not hide the package's files, then run the check again.",
    })
    expect((await getPolicy(1)).outcome).toBe("pass")
  })

  it("Architecture fails when dependency-cruiser read 0 modules", async () => {
    const getPolicy = (totalCruised: number) =>
      createArchitectureCheck().policy(
        makeContext(makeJsonResult({ summary: { violations: [], totalCruised } })),
      )
    expect(await getPolicy(0)).toEqual({
      outcome: "fail",
      rationale:
        "Architecture: dependency-cruiser read 0 modules, so no dependency rule was checked. Put the package's code under the path this check reads (src/ by default), then run the check again.",
    })
    expect((await getPolicy(1)).outcome).toBe("pass")
  })

  it("Duplication fails when jscpd read 0 files (jscpd 5.4.4 writes total.sources)", async () => {
    const getPolicy = () => DUPLICATION_CHECK.policy(makeContext(makeJsonResult(undefined)))
    getJscpdReport({ percentage: 0, sources: 0, lines: 0 })
    expect(await getPolicy()).toEqual({
      outcome: "fail",
      rationale:
        "Duplication: jscpd read 0 files, so no duplication was measured. Put the package's code under the path this check reads (src/ by default), then run the check again.",
    })
    getJscpdReport({ percentage: 0, sources: 1, lines: 10 })
    expect((await getPolicy()).outcome).toBe("pass")
  })
})
