import { createRequire } from "node:module"
import { describe, expect, it } from "vitest"
import * as logs from "../logs.js"
import * as helpers from "repo-contract/helpers"

describe("@maverickcer/internal-package-contract/logs", () => {
  it("hands out the very hooks repo-contract ships, under verb-first names, so nothing is rewritten here", () => {
    expect(logs.createEvidenceLogHandler).toBe(helpers.onEvidenceSaveToRepoContractLogs)
    expect(logs.createVerdictLogHandler).toBe(helpers.onVerdictPrependRepoContractLogs)
    expect(logs.createRepoContractLogs).toBe(helpers.repoContractLogs)
    expect(logs.REPO_CONTRACT_LOG_DIRECTORY).toBe(helpers.REPO_CONTRACT_LOG_DIRECTORY)
    expect(logs.REPO_CONTRACT_LOG_EVIDENCE_MARKER).toBe(helpers.REPO_CONTRACT_LOG_EVIDENCE_MARKER)
  })

  it("exports exactly those five values, none under repo-contract's own function names", () => {
    expect(Object.keys(logs).sort()).toEqual(
      [
        "REPO_CONTRACT_LOG_DIRECTORY",
        "REPO_CONTRACT_LOG_EVIDENCE_MARKER",
        "createEvidenceLogHandler",
        "createRepoContractLogs",
        "createVerdictLogHandler",
      ].sort(),
    )
  })

  it("is a published export of the package", () => {
    const manifest = createRequire(import.meta.url)("../package.json") as {
      exports: Record<string, string>
      files: string[]
    }
    expect(manifest.exports["./logs"]).toBe("./logs.ts")
    expect(manifest.files).toContain("logs.ts")
  })
})
