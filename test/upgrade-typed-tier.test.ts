// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { getTypedTierStep } from "../scripts/upgrade/run.mjs"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-typed-tier-"))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe("getTypedTierStep", () => {
  it("names the step for an ESLint config that does not use the typed tier", () => {
    writeFileSync(
      path.join(dir, "eslint.config.js"),
      'import baseline from "@maverickcer/internal-package-contract/eslint"\nexport default [...baseline]\n',
    )
    const step = getTypedTierStep(dir)
    expect(step).toContain("eslint.config.js does not use the type-checked tier.")
    expect(step).toContain(
      'import { createTypedConfig } from "@maverickcer/internal-package-contract/eslint-typed"',
    )
    expect(step).toContain("...createTypedConfig({ tsconfigRootDir: import.meta.dirname })")
    expect(step).toContain('MIGRATING.md, "To 0.22.0"')
  })

  it("says nothing once the config uses the typed tier", () => {
    writeFileSync(
      path.join(dir, "eslint.config.mjs"),
      'import { createTypedConfig } from "@maverickcer/internal-package-contract/eslint-typed"\n',
    )
    expect(getTypedTierStep(dir)).toBeUndefined()
  })

  it("says nothing for a package with no ESLint config", () => {
    expect(getTypedTierStep(dir)).toBeUndefined()
  })

  it("reads the first config ESLint would load", () => {
    writeFileSync(path.join(dir, "eslint.config.ts"), "export default []\n")
    expect(getTypedTierStep(dir)).toMatch(/^eslint\.config\.ts does not use/u)
  })

  it("matches the template, which turns the tier on", () => {
    expect(
      getTypedTierStep(path.resolve(import.meta.dirname, "../template/package")),
    ).toBeUndefined()
  })
})
