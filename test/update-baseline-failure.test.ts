import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it, vi } from "vitest"
import { getEmptyHooksPath } from "./support.js"

vi.mock("../scripts/api-contract/extractor-adapter.js", () => ({
  getApiExtractorVersion: () => "0.0.0",
  runApiExtractorForTarget: () => ({
    succeeded: false,
    errorCount: 3,
    warningCount: 0,
    apiJsonFilePath: "unused",
    dtsRollupFilePath: "unused",
    apiReportFilePath: "unused",
  }),
}))

const { runMain, runUpdateBaseline } = await import("../scripts/api-contract/update-baseline.js")

const ROOT = mkdtempSync(path.join(tmpdir(), "ipc-update-failure-"))
execFileSync("git", ["-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q", "-b", "main"], {
  cwd: ROOT,
  stdio: "ignore",
})
writeFileSync(path.join(ROOT, "package.json"), JSON.stringify({ name: "fx", version: "1.0.0" }))
writeFileSync(path.join(ROOT, "typedoc.json"), JSON.stringify({ entryPoints: ["src/index.ts"] }))
afterAll(() => rmSync(ROOT, { recursive: true, force: true }))

describe("runUpdateBaseline() when API Extractor fails", () => {
  it("reports the target as failed, with the error count", async () => {
    expect(await runUpdateBaseline(ROOT)).toEqual([
      {
        target: "index",
        status: "failed",
        message: "API Extractor reported 3 error(s); see stderr above for details.",
      },
    ])
  })

  it("sends the failure to stderr and exits 1", async () => {
    const out: string[] = []
    const err: string[] = []
    const code = await runMain(ROOT, {
      writeStdout: (t) => out.push(t),
      writeStderr: (t) => err.push(t),
    })
    expect(code).toBe(1)
    expect(out).toEqual([])
    expect(err).toEqual([
      "[index] API Extractor reported 3 error(s); see stderr above for details.\n",
    ])
  })
})
