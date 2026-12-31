import { spawnSync } from "node:child_process"
import path from "node:path"
import { describe, expect, it } from "vitest"

const SCRIPT = path.resolve(import.meta.dirname, "..", "scripts", "run-contract.mjs")

describe("npm run contract, typed wrongly", () => {
  it("tells a usage mistake in one line with no stack, and exits 1 before any check runs", () => {
    const ran = spawnSync(process.execPath, [SCRIPT, "--skip", "NoSuchCheck"], { encoding: "utf8" })
    expect(ran.status).toBe(1)
    expect(ran.stderr).toMatch(/^contract: Unknown check "NoSuchCheck"\. Declared checks: /u)
    expect(ran.stderr.trim().split("\n")).toHaveLength(1)
    expect(ran.stdout).not.toMatch(/\[(?:PASS|FAIL)\]/u)
  }, 180_000)
})
