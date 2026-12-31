// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { getSecurityRecipe } from "./security-recipe.js"

const ROOT = path.resolve(import.meta.dirname, "..")
const RECIPE = getSecurityRecipe(readFileSync(path.join(ROOT, "SECURITY.md"), "utf8"))
const PKG = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
  dependencies: Record<string, string>
  peerDependencies: Record<string, string>
  overrides: Record<string, unknown>
}

// Offline: no network and no install. The release test runs the recipe for real before each pack; this one makes
// a SECURITY.md that drifts from what this package itself runs fail at the commit.
describe("SECURITY.md's overrides recipe", () => {
  it("parses: scoped overrides of version ranges or npm aliases, and npm commands for an older lock", () => {
    expect(Object.keys(RECIPE.overrides).length).toBeGreaterThan(0)
    for (const scoped of Object.values(RECIPE.overrides)) {
      expect(Object.keys(scoped).length).toBeGreaterThan(0)
      for (const range of Object.values(scoped))
        expect(range).toMatch(/^(?:npm:[a-z@][\w./@-]*@)?\^\d+\.\d+\.\d+$/u)
    }
    expect(RECIPE.commands.length).toBeGreaterThan(0)
    for (const command of RECIPE.commands) expect(command).toMatch(/^npm [a-z]/u)
  })

  it("is what this package's own package.json overrides, entry for entry", () => {
    for (const [tool, scoped] of Object.entries(RECIPE.overrides))
      expect({ [tool]: PKG.overrides[tool] }).toStrictEqual({ [tool]: scoped })
  })

  it("leaves out no override this package has: a table names any that is not for a package to copy", () => {
    const extra = Object.keys(PKG.overrides).filter((key) => !(key in RECIPE.overrides))
    expect([...RECIPE.ownOverrides].sort()).toStrictEqual(extra.sort())
  })

  it("scopes each override to a tool this package installs, or names as a peer, for the packages that use it", () => {
    for (const tool of Object.keys(RECIPE.overrides))
      expect({ ...PKG.dependencies, ...PKG.peerDependencies }).toHaveProperty([tool])
  })

  it("keeps pa11y on puppeteer-core, so installing this package downloads no Chrome", () => {
    expect(RECIPE.overrides["pa11y"]).toStrictEqual({ puppeteer: "npm:puppeteer-core@^25.19.0" })
  })
})
