import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createLicensesCheck } from "../checks/licenses.js"
import { makeContext, makeJsonResult, makeResult } from "./support.js"

const SCRIPT = path.resolve(import.meta.dirname, "../scripts/licenses.mjs")
let dir = ""

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-licenses-check-"))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const install = (name: string, license: string) => {
  mkdirSync(path.join(dir, "node_modules", name), { recursive: true })
  writeFileSync(
    path.join(dir, "node_modules", name, "package.json"),
    JSON.stringify({ name, version: "1.0.0", license }),
  )
}

/** Runs the script under plain Node, as the check does, not through the test runner's loader. */
const runScript = () => {
  const out = spawnSync(process.execPath, [SCRIPT], { cwd: dir, encoding: "utf8" })
  expect(out.status, out.stderr).toBe(0)
  return JSON.parse(out.stdout) as Record<string, unknown>
}

describe("scripts/licenses.mjs under plain Node", { timeout: 180_000 }, () => {
  it("loads its data packages and prints the verdict as JSON", () => {
    install("a", "MIT")
    install("b", "LicenseRef-Proprietary")
    writeFileSync(
      path.join(dir, "package-lock.json"),
      JSON.stringify({
        lockfileVersion: 3,
        packages: {
          "": { name: "root", version: "1.0.0" },
          "node_modules/a": { version: "1.0.0" },
          "node_modules/b": { version: "1.0.0" },
        },
      }),
    )
    expect(runScript()).toEqual({
      ok: true,
      source: "--osi",
      evaluated: 2,
      unapproved: [{ name: "b", version: "1.0.0", license: "LicenseRef-Proprietary" }],
    })
  })

  it("prints the reason, with the next step, when it cannot judge", () => {
    expect(runScript()).toEqual({
      ok: false,
      reason: expect.stringMatching(/no package-lock\.json.*Run `npm install`/u),
    })
  })
})

describe("Licenses check", () => {
  it("runs the script under node and reads JSON", () => {
    const check = createLicensesCheck()
    expect(check.run).toEqual(["node", expect.stringMatching(/scripts[\\/]licenses\.mjs$/u)])
    expect(check.output).toEqual({ format: "json" })
  })

  it("passes, naming the policy and how many packages it judged", async () => {
    expect(
      await createLicensesCheck().policy(
        makeContext(
          makeJsonResult({ ok: true, source: ".licensee.json", evaluated: 12, unapproved: [] }),
        ),
      ),
    ).toEqual({
      outcome: "pass",
      rationale:
        "Licenses: found 0 of 12 production dependencies with a license .licensee.json does not approve.",
    })
    expect(
      await createLicensesCheck().policy(
        makeContext(makeJsonResult({ ok: true, source: "--osi", evaluated: 1, unapproved: [] })),
      ),
    ).toEqual({
      outcome: "pass",
      rationale: "Licenses: found 0 of 1 production dependencies without an OSI-approved license.",
    })
  })

  it("fails with each package on its own line and the next step for the policy in use", async () => {
    const unapproved = [
      { name: "a", version: "1.0.0", license: "WTFPL" },
      { name: "b", version: "2.0.0" },
    ]
    expect(
      await createLicensesCheck().policy(
        makeContext(
          makeJsonResult({ ok: true, source: ".licensee.json", evaluated: 5, unapproved }),
        ),
      ),
    ).toEqual({
      outcome: "fail",
      rationale: [
        "Licenses: found 2 production dependency(ies) that .licensee.json does not approve:",
        "- a@1.0.0: WTFPL",
        "- b@2.0.0: unknown license",
        "Replace each one, or approve its license (licenses.spdx, licenses.blueOak) or its version (packages) in .licensee.json, then run the contract again.",
      ].join("\n"),
    })
    expect(
      await createLicensesCheck().policy(
        makeContext(
          makeJsonResult({
            ok: true,
            source: "--osi",
            evaluated: 5,
            unapproved: unapproved.slice(0, 1),
          }),
        ),
      ),
    ).toEqual({
      outcome: "fail",
      rationale: [
        "Licenses: found 1 production dependency(ies) without an OSI-approved license:",
        "- a@1.0.0: WTFPL",
        "Replace each one, or create a .licensee.json that approves it, then run the contract again.",
      ].join("\n"),
    })
  })

  it("fails with the script's reason when it cannot judge", async () => {
    expect(
      await createLicensesCheck().policy(
        makeContext(makeJsonResult({ ok: false, reason: "Run `npm install`." })),
      ),
    ).toEqual({
      outcome: "fail",
      rationale:
        "Licenses: the check cannot judge the licenses. Fix this, then run the contract again:\n- Run `npm install`.",
    })
  })

  it("fails when the script does not run to completion", async () => {
    const result = await createLicensesCheck().policy(
      makeContext(makeResult({ status: "timed_out" })),
    )
    expect(result.outcome).toBe("fail")
  })
})

describe("the Licenses check without a report", () => {
  it("names the check when the script printed no JSON, and the program when it was stopped", async () => {
    const { policy } = createLicensesCheck()
    const unreadable = await policy(makeContext(makeJsonResult(undefined, { stdout: "not json" })))
    expect(unreadable.outcome).toBe("fail")
    expect(unreadable.rationale).toMatch(/^Licenses: output could not be parsed as JSON\./u)
    const stopped = await policy(makeContext(makeJsonResult(undefined, { status: "timed_out" })))
    expect(stopped).toEqual({
      outcome: "fail",
      rationale: "node did not run to completion (status: timed_out).",
    })
  })
})
