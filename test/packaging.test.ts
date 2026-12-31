import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { PACKAGING_CHECK } from "../checks/packaging.js"
import { createStandardChecks } from "../checks/standard.js"
import { makeContext, makeResult } from "./support.js"

const SCRIPT = readFileSync(path.join(import.meta.dirname, "../scripts/run-publint.mjs"), "utf8")

describe("Packaging", () => {
  it("is the check the standard runs under that name, after Tests so two packs never race", () => {
    expect(createStandardChecks({}).Packaging).toMatchObject({
      run: PACKAGING_CHECK.run,
      dependsOn: ["Tests"],
    })
  })

  it("runs publint through the script that lints the packed tarball", () => {
    expect(PACKAGING_CHECK.run).toEqual([
      "node",
      expect.stringMatching(/scripts[\\/]run-publint\.mjs$/u),
    ])
  })

  it("packs without lifecycle scripts and hands publint the tarball, not the working tree", () => {
    expect(SCRIPT).toContain('"--ignore-scripts"')
    expect(SCRIPT).toContain('"npm"')
    expect(SCRIPT).toContain("const tarball = path.join(PACK_DIR, filename)")
    expect(SCRIPT).toContain('["run", tarball, "--pack", "false"]')
  })

  it("passes on a clean publint run", () => {
    const outcome = PACKAGING_CHECK.policy?.(
      makeContext(makeResult({ stdout: "All good!\n" })),
    ) as {
      outcome: string
    }
    expect(outcome.outcome).toBe("pass")
  })

  it("fails on a packaging error", () => {
    const outcome = PACKAGING_CHECK.policy?.(
      makeContext(makeResult({ exitCode: 1, stdout: "Errors:\n1. pkg.exports is invalid\n" })),
    ) as { outcome: string }
    expect(outcome.outcome).toBe("fail")
  })
})
