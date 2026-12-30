import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { securitySecrets as securitySecretsPreset } from "repo-contract/presets"
import { createSecuritySecretsCheck } from "../checks/security-secrets.js"
import { PACKAGE_ROOT } from "../checks/shared.js"
import { runSecretlint } from "../scripts/secret-scan.mjs"

let cwd: string

beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), "ipc-security-secrets-test-"))
  vi.spyOn(process, "cwd").mockReturnValue(cwd)
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(cwd, { recursive: true, force: true })
})

describe("createSecuritySecretsCheck", () => {
  it("scans with the bundled rules when the package has no config", () => {
    const run = createSecuritySecretsCheck().run as string[]
    expect(run).toEqual(["node", run[1], "--output", "reports/secretlint.json"])
    expect(run[1]).toBe(path.join(PACKAGE_ROOT, "scripts", "run-secretlint.mjs"))
  })

  it.each([
    ".secretlintrc.json",
    ".secretlintrc.jsonc",
    ".secretlintrc.yml",
    ".secretlintrc.yaml",
    ".secretlintrc.js",
    ".secretlintrc",
    "secretlint.config.js",
    "secretlint.config.mjs",
  ])("names the package's own %s", (name) => {
    writeFileSync(path.join(cwd, name), "{}")
    const run = createSecuritySecretsCheck().run as string[]
    expect(run.slice(2)).toEqual([
      "--output",
      "reports/secretlint.json",
      "--secretlintrc",
      path.join(cwd, name),
    ])
  })

  it("judges the report as repo-contract's preset does", () => {
    expect(createSecuritySecretsCheck().policy).toBe(securitySecretsPreset.policy)
  })
})

describe("bundled secretlint config", () => {
  // Both keys are built at run time so a scan of this file finds no whole key.
  const sample = "wJalrXUtnFEMI/K7MDENG" + "/bPxRfiCYEXAMPLEKEY"
  // secretlint skips keys that read as placeholders, so the other key is 40 spread-out characters.
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
  const other = Array.from({ length: 40 }, (_, i) => alphabet[(i * 37 + 11) % 62]).join("")
  let dir = ""

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "secretlint-aws-"))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  async function scan(secret: string): Promise<number> {
    const file = path.join(dir, "key.ts")
    writeFileSync(file, `export const secretAccessKey = "${secret}"\n`)
    return runSecretlint([file], dir, vi.fn())
  }

  it("allows the AWS published sample secret key", async () => {
    expect(await scan(sample)).toBe(0)
  })

  it("still reports any other AWS secret key", async () => {
    expect(await scan(other)).toBe(1)
  })
})
